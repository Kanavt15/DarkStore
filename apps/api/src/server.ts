import { createServer } from 'node:http';
import { createDatabase } from '@darkstore/db';
import { createApp } from './app';
import { startSocketServer } from './modules/realtime/socket-server';
import { loadConfig } from './platform/config';
import { createLogger } from './platform/logger';
import { connectRedis } from './platform/redis';

const config = loadConfig();
const logger = createLogger(config.LOG_LEVEL);
const { db, pool } = createDatabase(config.DATABASE_URL, { maxConnections: 20 });
pool.on('error', (error) => logger.error({ err: error }, 'Idle Postgres connection failed'));
const redis = connectRedis(config.REDIS_URL, logger, { keyPrefix: `${config.REDIS_PREFIX}:` });

const { app, accessTokens } = createApp({ config, db, redis, logger });
const server = createServer(app);
const sockets = startSocketServer(server, { config, redis, accessTokens, logger });
server.listen(config.API_PORT, () => logger.info({ port: config.API_PORT }, 'API listening'));

function shutDown(signal: string) {
  logger.info({ signal }, 'Shutting down');
  // Closes the sockets first, then waits for requests that are still running.
  void sockets
    .close()
    .then(() => {
      redis.disconnect();
      return pool.end();
    })
    .then(() => process.exit(0));
  // Do not wait forever for a stuck request.
  setTimeout(() => process.exit(1), 10_000).unref();
}
process.once('SIGTERM', shutDown);
process.once('SIGINT', shutDown);
