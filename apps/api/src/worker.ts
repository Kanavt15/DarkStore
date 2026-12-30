import { createDatabase } from '@darkstore/db';
import { watchBacklog } from './modules/events/backlog';
import { demandConsumer } from './modules/events/demand';
import { relayOutbox } from './modules/events/outbox';
import { openEventQueue, startEventWorker } from './modules/events/queue';
import { isPostgresUp } from './modules/health/routes';
import { simulateDelivery } from './modules/orders/delivery-sweep';
import { expireUnpaidOrders } from './modules/orders/expiry-sweep';
import { sendDueRefunds } from './modules/payments/refund-sweep';
import { setUpPayments } from './modules/payments/setup';
import { createAnnouncer, realtimeConsumer } from './modules/realtime/announce';
import { simulateRushHour } from './modules/rush-hour/sweep';
import { loadConfig } from './platform/config';
import { startInternalServer } from './platform/internal-server';
import { createLogger } from './platform/logger';
import { createMetrics } from './platform/metrics';
import { connectRedis } from './platform/redis';
import { startSweep } from './platform/sweeps';
import { tidyUp } from './platform/tidy-up';

const config = loadConfig();
const logger = createLogger(config.LOG_LEVEL).child({ process: 'worker' });
const { db, pool } = createDatabase(config.DATABASE_URL, { maxConnections: 15 });
pool.on('error', (error) => logger.error({ err: error }, 'Idle Postgres connection failed'));
const payments = setUpPayments(config);
const metrics = createMetrics('worker');
metrics.watchPool(pool);
watchBacklog(db, metrics);

const queueOptions = { redisUrl: config.REDIS_URL, prefix: config.REDIS_PREFIX, logger };
const queue = openEventQueue(queueOptions);
const publisher = connectRedis(config.REDIS_URL, logger);
const events = startEventWorker({
  ...queueOptions,
  metrics,
  consumers: [
    demandConsumer(db),
    realtimeConsumer(createAnnouncer(publisher, config.REDIS_PREFIX)),
  ],
});

// Sweeps read their work from Postgres. Losing Redis only makes the relay wait.
const deps = { logger, metrics };
const sweeps = [
  startSweep(deps, {
    name: 'relay-events',
    everyMs: 250,
    run: () => relayOutbox(db, queue),
    logLevel: 'debug',
  }),
  startSweep(deps, {
    name: 'expire-orders',
    everyMs: 2_000,
    run: () => expireUnpaidOrders(db),
  }),
  startSweep(deps, {
    name: 'send-refunds',
    everyMs: 2_000,
    run: () => sendDueRefunds({ db, providers: payments.providers, logger }),
  }),
  startSweep(deps, {
    name: 'simulate-delivery',
    everyMs: 1_000,
    run: () => simulateDelivery(db, config),
  }),
  startSweep(deps, {
    name: 'simulate-rush-hour',
    everyMs: 1_000,
    run: () => simulateRushHour({ db, payments, logger, config }),
    logLevel: 'debug',
  }),
  startSweep(deps, { name: 'tidy-up', everyMs: 60 * 60 * 1000, run: () => tidyUp(db) }),
];
const internal = startInternalServer({
  port: config.WORKER_METRICS_PORT,
  logger,
  metrics,
  isReady: () => isPostgresUp(db),
});
logger.info('Worker started');

async function shutDown(signal: string) {
  logger.info({ signal }, 'Shutting down');
  setTimeout(() => process.exit(1), 10_000).unref();
  internal.close();
  await Promise.all(sweeps.map((sweep) => sweep.stop()));
  // Lets events that are being handled finish before their connections close.
  await events.close();
  await queue.close();
  publisher.disconnect();
  await pool.end();
  process.exit(0);
}
process.once('SIGTERM', (signal) => void shutDown(signal));
process.once('SIGINT', (signal) => void shutDown(signal));
