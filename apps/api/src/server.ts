import { createServer } from 'node:http';
import { createDatabase } from '@darkstore/db';
import { createApp } from './app';
import { isPostgresUp } from './modules/health/routes';
import { startSocketServer } from './modules/realtime/socket-server';
import { loadConfig } from './platform/config';
import { startInternalServer } from './platform/internal-server';
import { letGoOfConnections } from './platform/let-go';
import { createLogger } from './platform/logger';
import { createMetrics } from './platform/metrics';
import { connectRedis } from './platform/redis';

const config = loadConfig();
const logger = createLogger(config.LOG_LEVEL);
const { db, pool } = createDatabase(config.DATABASE_URL, { maxConnections: 20 });
pool.on('error', (error) => logger.error({ err: error }, 'Idle Postgres connection failed'));
const redis = connectRedis(config.REDIS_URL, logger, { keyPrefix: `${config.REDIS_PREFIX}:` });

const metrics = createMetrics('api');
metrics.watchPool(pool);

const { app, accessTokens } = createApp({ config, db, redis, logger, metrics });
const server = createServer(app);
// Proxies keep idle connections for up to two minutes. Closing one sooner than they do could
// cut off a request that is already on its way.
server.keepAliveTimeout = 130_000;
const sockets = startSocketServer(server, { config, redis, accessTokens, logger });
metrics.watch('socket_connections', 'Open live connections', () => sockets.io.engine.clientsCount);
const internal = startInternalServer({
  port: config.API_METRICS_PORT,
  logger,
  metrics,
  isReady: () => isPostgresUp(db),
});
server.listen(config.API_PORT, () => logger.info({ port: config.API_PORT }, 'API listening'));

function shutDown(signal: string) {
  logger.info({ signal }, 'Shutting down');
  internal.close();
  void letGoOfConnections(server)
    // Closes the sockets first, then waits for requests that are still running.
    .then(() => sockets.close())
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
