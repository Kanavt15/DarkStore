import { randomBytes } from 'node:crypto';
import { seedDatabase } from '@darkstore/db/seed';
import { createTestDatabase } from '@darkstore/db/testing';
import { pino } from 'pino';
import request from 'supertest';
import { inject } from 'vitest';
import { createApp } from '../src/app';
import { setUpPayments, type PaymentSetup } from '../src/modules/payments/setup';
import { loadConfig, type Config } from '../src/platform/config';
import { createMetrics } from '../src/platform/metrics';
import { connectRedis } from '../src/platform/redis';
import { deleteKeys } from './delete-keys';

export const PASSWORD = 'correct horse battery staple';
export const WEB_ORIGIN = 'http://localhost:3000';

/** The real app on its own seeded database, with its own prefix in the shared Redis. */
export async function startTestApp(
  overrides: Partial<Config> = {},
  options: { payments?: (config: Config) => PaymentSetup } = {},
) {
  const database = await createTestDatabase(inject('templateDatabase'), { maxConnections: 20 });
  const seeded = await seedDatabase(database.db, { demoPassword: PASSWORD });

  const config: Config = {
    ...loadConfig({
      ...process.env,
      NODE_ENV: 'test',
      REDIS_PREFIX: `test-${randomBytes(6).toString('hex')}`,
      WEB_ORIGINS: WEB_ORIGIN,
      JWT_SECRET: 'test-secret-that-is-long-enough-to-pass',
    }),
    ...overrides,
  };
  const logger = pino({ level: 'silent' });
  const redis = connectRedis(config.REDIS_URL, logger, {
    keyPrefix: `${config.REDIS_PREFIX}:`,
  });
  await new Promise<void>((resolve, reject) => {
    redis.once('ready', resolve);
    redis.once('error', reject);
  });

  const metrics = createMetrics('api');
  const payments = (options.payments ?? setUpPayments)(config);
  const { app, routes, accessTokens } = createApp({
    config,
    db: database.db,
    redis,
    logger,
    metrics,
    payments,
  });

  return {
    app,
    routes,
    accessTokens,
    config,
    redis,
    logger,
    metrics,
    payments,
    db: database.db,
    databaseUrl: database.url,
    storeId: seeded.storeId,
    /** A client that keeps cookies, signed in as one of the demo users. */
    async signIn(role: 'customer' | 'picker' | 'manager') {
      const agent = request.agent(app);
      const email = `${role}@darkstore.test`;
      await agent.post('/api/auth/login').send({ email, password: PASSWORD }).expect(200);
      return agent;
    },
    async stop() {
      redis.disconnect();
      await deleteKeys(config.REDIS_URL, config.REDIS_PREFIX);
      await database.destroy();
    },
  };
}

export type TestApp = Awaited<ReturnType<typeof startTestApp>>;

/** Finds one Set-Cookie header, for checking attributes a cookie jar hides. */
export function setCookie(response: request.Response, name: string): string {
  const header = response.headers['set-cookie'] as unknown as string[] | undefined;
  const cookie = header?.find((value) => value.startsWith(`${name}=`));
  if (!cookie) throw new Error(`No ${name} cookie in the response`);
  return cookie;
}

/** The `name=value` part of a Set-Cookie header, ready to send back. */
export const cookiePair = (response: request.Response, name: string): string =>
  setCookie(response, name).split(';')[0]!;
