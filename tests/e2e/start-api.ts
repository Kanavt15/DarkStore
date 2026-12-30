/** Starts the real API and worker on a freshly seeded database that only these tests use. */
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createDatabase, users } from '@darkstore/db';
import { migrateDatabase } from '@darkstore/db/migrate';
import { seedDatabase } from '@darkstore/db/seed';
import { seedDemandHistory } from '@darkstore/db/seed/demand';
import { eq } from 'drizzle-orm';
import pg from 'pg';
import { API_PORT, WEB_PORT } from './ports.mjs';
import { deleteKeys } from '../../apps/api/test/delete-keys';
import { PICKERS, SHOPPERS, testEmail } from './people';

const DATABASE = 'darkstore_e2e';
// Redis is shared with development, so queues and messages need a space of their own.
const REDIS_PREFIX = 'darkstore-e2e';
const envFile = fileURLToPath(new URL('../../.env', import.meta.url));
if (existsSync(envFile)) process.loadEnvFile(envFile);

const url = new URL(process.env.DATABASE_URL!);
url.pathname = '/postgres';
const admin = new pg.Client({ connectionString: url.toString() });
await admin.connect();
await admin.query(`DROP DATABASE IF EXISTS ${DATABASE} WITH (FORCE)`);
await admin.query(`CREATE DATABASE ${DATABASE}`);
await admin.end();

url.pathname = `/${DATABASE}`;
process.env.DATABASE_URL = url.toString();
await migrateDatabase(url.toString());
const { db, pool } = createDatabase(url.toString());
await seedDatabase(db, { demoPassword: 'e2e-password' });
await seedDemandHistory(db);
// Tests run side by side, so each needs people of its own.
const [demo] = await db.select().from(users).where(eq(users.email, 'picker@darkstore.test'));
const { passwordHash, storeId } = demo!;
await db.insert(users).values([
  ...SHOPPERS.map((name) => ({
    name: 'Test Shopper',
    email: testEmail(name),
    role: 'CUSTOMER' as const,
    passwordHash,
  })),
  ...PICKERS.map((name) => ({
    name: 'Test Picker',
    email: testEmail(name),
    role: 'PICKER' as const,
    storeId,
    passwordHash,
  })),
]);
await pool.end();
await deleteKeys(process.env.REDIS_URL!, REDIS_PREFIX);

process.env.API_PORT = String(API_PORT);
process.env.API_METRICS_PORT = '0';
process.env.WORKER_METRICS_PORT = '0';
process.env.WEB_ORIGINS = `http://localhost:${WEB_PORT}`;
process.env.LOG_LEVEL = 'warn';
process.env.REDIS_PREFIX = REDIS_PREFIX;
process.env.DISPATCH_AFTER_SECONDS = '2';
process.env.DELIVER_AFTER_SECONDS = '3';
await import('../../apps/api/src/server');
await import('../../apps/api/src/worker');
