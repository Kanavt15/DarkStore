/** Starts the real API on a freshly seeded database that only these tests use. */
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createDatabase } from '@darkstore/db';
import { migrateDatabase } from '@darkstore/db/migrate';
import { seedDatabase } from '@darkstore/db/seed';
import pg from 'pg';
import { API_PORT, WEB_PORT } from './ports.mjs';

const DATABASE = 'darkstore_e2e';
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
await pool.end();

process.env.API_PORT = String(API_PORT);
process.env.WEB_ORIGINS = `http://localhost:${WEB_PORT}`;
process.env.LOG_LEVEL = 'warn';
await import('../../apps/api/src/server');
