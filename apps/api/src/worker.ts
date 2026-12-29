import { createDatabase } from '@darkstore/db';
import { expireUnpaidOrders } from './modules/orders/expiry-sweep';
import { sendDueRefunds } from './modules/payments/refund-sweep';
import { setUpPayments } from './modules/payments/setup';
import { loadConfig } from './platform/config';
import { createLogger } from './platform/logger';
import { startSweep } from './platform/sweeps';

const config = loadConfig();
const logger = createLogger(config.LOG_LEVEL).child({ process: 'worker' });
const { db, pool } = createDatabase(config.DATABASE_URL, { maxConnections: 5 });
pool.on('error', (error) => logger.error({ err: error }, 'Idle Postgres connection failed'));
const { providers } = setUpPayments(config);

// Sweeps read their work from Postgres, so they need no queue and survive losing Redis.
const sweeps = [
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
];
logger.info('Worker started');

function shutDown(signal: string) {
  logger.info({ signal }, 'Shutting down');
  void Promise.all(sweeps.map((sweep) => sweep.stop()))
    .then(() => pool.end())
    .then(() => process.exit(0));
  setTimeout(() => process.exit(1), 10_000).unref();
}
process.once('SIGTERM', shutDown);
process.once('SIGINT', shutDown);
