import type { Server as HttpServer } from 'node:http';
import {
  SOCKET_PATH,
  type ClientToServerEvents,
  type ServerToClientEvents,
} from '@darkstore/contracts';
import { createAdapter } from '@socket.io/redis-adapter';
import cookieParser from 'cookie-parser';
import type { Request } from 'express';
import type { Redis } from 'ioredis';
import type { Logger } from 'pino';
import { Server } from 'socket.io';
import type { Config } from '../../platform/config';
import { isAllowedOrigin } from '../../platform/origin-check';
import { connectPatientRedis } from '../../platform/redis';
import type { AccessTokens, Session } from '../auth/access-tokens';
import { ACCESS_COOKIE } from '../auth/cookies';
import { userRooms } from '../orders/policy';
import { socketKey } from './announce';

/**
 * How many sockets one user can have on each API server. Every open tab uses one. Those
 * beyond it are refused, and their pages ask for news every few seconds instead.
 */
export const SOCKETS_PER_USER = 20;

/**
 * Live updates. The server alone puts sockets into rooms, from the signed-in user,
 * so there is no request a client could make to hear about someone else's orders.
 */
export function startSocketServer(
  server: HttpServer,
  deps: { config: Config; redis: Redis; accessTokens: AccessTokens; logger: Logger },
) {
  const { config, redis, accessTokens, logger } = deps;
  const subscriber = connectPatientRedis(config.REDIS_URL, logger);

  const io = new Server<ClientToServerEvents, ServerToClientEvents, Record<string, never>, Session>(
    server,
    {
      path: SOCKET_PATH,
      addTrailingSlash: false,
      serveClient: false,
      // Long polling would need every request of a session to reach the same server.
      transports: ['websocket'],
      // Clients have nothing to send.
      maxHttpBufferSize: 1_000,
      allowRequest: (req, decide) =>
        decide(null, isAllowedOrigin(config.WEB_ORIGINS, req.headers.origin)),
      adapter: createAdapter(redis, subscriber, { key: socketKey(config.REDIS_PREFIX) }),
    },
  );

  io.engine.use(cookieParser());
  io.use((socket, next) => {
    const cookies = (socket.request as Request).cookies as Record<string, string | undefined>;
    accessTokens.verify(cookies[ACCESS_COOKIE]).then((session) => {
      if (!session) return next(new Error('UNAUTHENTICATED'));
      // Joining before the next socket is checked means that a burst is counted correctly.
      const ownSockets = `user:${session.user.id}`;
      const openCount = io.sockets.adapter.rooms.get(ownSockets)?.size ?? 0;
      if (openCount >= SOCKETS_PER_USER) return next(new Error('TOO_MANY_CONNECTIONS'));
      void socket.join(ownSockets);
      socket.data = session;
      next();
    }, next);
  });

  io.on('connection', (socket) => {
    const { user, expiresAt } = socket.data;
    void socket.join(userRooms(user));
    // A socket lasts no longer than the session that opened it. Clients then renew and return.
    const expiry = setTimeout(() => socket.disconnect(true), expiresAt.getTime() - Date.now());
    socket.on('disconnect', () => clearTimeout(expiry));
  });

  // Whatever was announced while Redis was away never reached the sockets held here.
  let hasBeenReady = false;
  subscriber.on('ready', () => {
    if (hasBeenReady) {
      // Answered only once the subscriptions sent before it are active again.
      subscriber.ping().then(
        () => io.local.emit('resync'),
        (error: unknown) => logger.warn({ err: error }, 'Could not resynchronize sockets'),
      );
    }
    hasBeenReady = true;
  });

  return {
    io,
    subscriber,
    /** Closes every socket and then the HTTP server. */
    async close() {
      await io.close();
      subscriber.disconnect();
    },
  };
}
