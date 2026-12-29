import { createDatabase } from '@darkstore/db';
import { demandConsumer } from './modules/events/demand';
import { relayOutbox } from './modules/events/outbox';
import { openEventQueue, startEventWorker } from './modules/events/queue';
import { simulateDelivery } from './modules/orders/delivery-sweep';
import { expireUnpaidOrders } from './modules/orders/expiry-sweep';
import { sendDueRefunds } from './modules/payments/refund-sweep';
import { setUpPayments } from './modules/payments/setup';
import { createAnnouncer, realtimeConsumer } from './modules/realtime/announce';
import { loadConfig } from './platform/config';
import { createLogger } from './platform/logger';
import { connectRedis } from './platform/redis';
import { startSweep } from './platform/sweeps';

const config = loadConfig();
const logger = createLogger(config.LOG_LEVEL).child({ process: 'worker' });
const { db, pool } = createDatabase(config.DATABASE_URL, { maxConnections: 15 });
pool.on('error', (error) => logger.error({ err: error }, 'Idle Postgres connection failed'));
const { providers } = setUpPayments(config);

const queueOptions = { redisUrl: config.REDIS_URL, prefix: config.REDIS_PREFIX, logger };
const queue = openEventQueue(queueOptions);
const publisher = connectRedis(config.REDIS_URL, logger);
const events = startEventWorker({
  ...queueOptions,
  consumers: [
    demandConsumer(db),
    realtimeConsumer(createAnnouncer(publisher, config.REDIS_PREFIX)),
  ],
});

// Sweeps read their work from Postgres. Losing Redis only makes the relay wait.
const sweeps = [
  startSweep(logger, {
    name: 'relay-events',
    everyMs: 250,
    run: () => relayOutbox(db, queue),
    logLevel: 'debug',
  }),
  startSweep(logger, {
    name: 'expire-orders',
    everyMs: 2_000,
    run: () => expireUnpaidOrders(db),
  }),
  startSweep(logger, {
    name: 'send-refunds',
    everyMs: 2_000,
    run: () => sendDueRefunds({ db, providers, logger }),
  }),
  startSweep(logger, {
    name: 'simulate-delivery',
    everyMs: 1_000,
    run: () => simulateDelivery(db, config),
  }),
];
logger.info('Worker started');

async function shutDown(signal: string) {
  logger.info({ signal }, 'Shutting down');
  setTimeout(() => process.exit(1), 10_000).unref();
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
