import { randomBytes } from 'node:crypto';
import pg from 'pg';
import type { TestProject } from 'vitest/node';
import { createDatabase } from './client';
import { loadRootEnv, requireEnv } from './env';
import { migrateDatabase } from './migrate';

/*
 * Tests run against real Postgres. The global setup migrates one template
 * database per run, and each test file clones it, so files can run in parallel
 * without sharing data. The development database is never touched.
 */

declare module 'vitest' {
  export interface ProvidedContext {
    templateDatabase: string;
  }
}

function urlFor(database: string): string {
  const url = new URL(requireEnv('DATABASE_URL'));
  url.pathname = `/${database}`;
  return url.toString();
}

async function runAsAdmin(sql: string): Promise<void> {
  const client = new pg.Client({ connectionString: urlFor('postgres') });
  await client.connect();
  try {
    await client.query(sql);
  } finally {
    await client.end();
  }
}

const uniqueName = (prefix: string) => `${prefix}_${randomBytes(6).toString('hex')}`;
const dropDatabase = (name: string) => runAsAdmin(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`);

/** Vitest global setup. */
export default async function setup(project: TestProject) {
  loadRootEnv();
  const template = uniqueName('darkstore_test_template');
  await runAsAdmin(`CREATE DATABASE "${template}"`);
  await migrateDatabase(urlFor(template));
  project.provide('templateDatabase', template);
  return () => dropDatabase(template);
}

/** A private, migrated, empty database. Call `destroy` when the file is done. */
export async function createTestDatabase(
  template: string,
  options: { maxConnections?: number } = {},
) {
  loadRootEnv();
  const name = uniqueName('darkstore_test');
  await runAsAdmin(`CREATE DATABASE "${name}" TEMPLATE "${template}"`);
  const url = urlFor(name);
  const { db, pool } = createDatabase(url, options);
  return {
    db,
    pool,
    url,
    destroy: async () => {
      await pool.end();
      await dropDatabase(name);
    },
  };
}

export type TestDatabase = Awaited<ReturnType<typeof createTestDatabase>>;
