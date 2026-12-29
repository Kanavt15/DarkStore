import {
  SOCKET_PATH,
  type ClientToServerEvents,
  type ServerToClientEvents,
} from '@darkstore/contracts';
import type { QueryClient } from '@tanstack/react-query';
import { io, type Socket } from 'socket.io-client';
import { fetchSession } from '@/features/session/use-session';
import { SESSION_KEY } from '@/lib/query-provider';

/** Changes that come close together are fetched once. */
const GATHER_MS = 200;
/** During a rush changes never stop coming, so pages refresh at a steady pace instead. */
const MIN_REFRESH_GAP_MS = 1_000;
/** Shorter gaps, such as renewing a session, are not worth mentioning. */
const LOST_AFTER_MS = 3_000;

const LIVE_KEYS = ['orders', 'picker-work', 'manager'];

/**
 * Keeps a socket open for the signed-in user. Its messages only say what changed;
 * the queries on screen then ask the API again. Returns a function that closes it.
 */
export function openConnection(
  client: QueryClient,
  onLiveChange: (isLive: boolean) => void,
): () => void {
  const socket: Socket<ServerToClientEvents, ClientToServerEvents> = io({
    path: SOCKET_PATH,
    addTrailingSlash: false,
    transports: ['websocket'],
    forceNew: true,
    // Phones that lose signal can leave an attempt hanging; the default waits 20 seconds.
    timeout: 5_000,
  });

  const stale = new Set<string>();
  let gathering: ReturnType<typeof setTimeout> | undefined;
  let lastRefresh = 0;
  const refresh = (...keys: string[]) => {
    for (const key of keys) stale.add(key);
    const wait = Math.max(GATHER_MS, lastRefresh + MIN_REFRESH_GAP_MS - Date.now());
    gathering ??= setTimeout(() => {
      gathering = undefined;
      lastRefresh = Date.now();
      for (const key of stale) void client.invalidateQueries({ queryKey: [key] });
      stale.clear();
    }, wait);
  };

  let losing: ReturnType<typeof setTimeout> | undefined;
  const startLosing = () => {
    losing ??= setTimeout(() => onLiveChange(false), LOST_AFTER_MS);
  };

  let isClosed = false;
  let refusals = 0;
  let renewing: ReturnType<typeof setTimeout> | undefined;
  /** The server ends sockets whose session has expired, and refuses new ones without one. */
  const renew = () => {
    renewing = setTimeout(
      () => {
        void client
          // Asking who is signed in renews an expired session on the way.
          .fetchQuery({ queryKey: SESSION_KEY, queryFn: fetchSession, staleTime: 0 })
          .then(
            (user) => {
              // Nobody is signed in any more: the provider sees that and closes this.
              if (user && !isClosed) socket.connect();
            },
            () => {
              if (!isClosed) renew();
            },
          );
      },
      Math.min(30_000, 500 * 2 ** refusals++),
    );
  };

  socket.on('connect', () => {
    refusals = 0;
    clearTimeout(losing);
    losing = undefined;
    onLiveChange(true);
    // Anything may have changed since this screen last heard from the server.
    refresh(...LIVE_KEYS);
  });
  socket.on('resync', () => refresh(...LIVE_KEYS));
  socket.on('order.changed', () => refresh('orders', 'manager'));
  socket.on('queue.changed', () => refresh('picker-work'));
  socket.on('floor.changed', () => refresh('manager'));
  socket.on('disconnect', (reason) => {
    startLosing();
    if (reason === 'io server disconnect') renew();
  });
  socket.on('connect_error', () => {
    startLosing();
    // Socket.IO retries network trouble by itself, but not a refusal.
    if (!socket.active) renew();
  });
  startLosing();

  return () => {
    isClosed = true;
    clearTimeout(gathering);
    clearTimeout(losing);
    clearTimeout(renewing);
    socket.disconnect();
  };
}
