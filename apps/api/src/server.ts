import { createDatabase } from '@darkstore/db';
import { createApp } from './app';
import { loadConfig } from './platform/config';
import { createLogger } from './platform/logger';
import { connectRedis } from './platform/redis';

const config = loadConfig();
const logger = createLogger(config.LOG_LEVEL);
const { db, pool } = createDatabase(config.DATABASE_URL, { maxConnections: 20 });
pool.on('error', (error) => logger.error({ err: error }, 'Idle Postgres connection failed'));
const redis = connectRedis(config.REDIS_URL, logger);

const { app } = createApp({ config, db, redis, logger });
const server = app.listen(config.API_PORT, (error?: Error) => {
  if (error) throw error;
  logger.info({ port: config.API_PORT }, 'API listening');
});

function shutDown(signal: string) {
  logger.info({ signal }, 'Shutting down');
  server.close(() => {
    redis.disconnect();
    void pool.end().then(() => process.exit(0));
  });
  // Do not wait forever for a stuck request.
  setTimeout(() => process.exit(1), 10_000).unref();
}
process.once('SIGTERM', shutDown);
process.once('SIGINT', shutDown);
