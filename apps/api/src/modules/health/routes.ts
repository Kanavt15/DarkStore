import type { Database } from '@darkstore/db';
import { sql } from 'drizzle-orm';
import type { Redis } from 'ioredis';
import type { Route } from '../../platform/routes';

const status = (check: Promise<unknown>): Promise<'up' | 'down'> =>
  check.then(
    () => 'up',
    () => 'down',
  );

export function healthRoutes({ db, redis }: { db: Database; redis: Redis }): Route[] {
  return [
    {
      method: 'get',
      path: '/health/live',
      access: 'public',
      handler: (_req, res) => {
        res.json({ status: 'ok' });
      },
    },
    {
      method: 'get',
      path: '/health/ready',
      access: 'public',
      handler: async (_req, res) => {
        const [postgres, redisStatus] = await Promise.all([
          status(db.execute(sql`select 1`)),
          status(redis.ping()),
        ]);
        // Redis is reported but not required: requests are still served without it.
        res.status(postgres === 'up' ? 200 : 503).json({ postgres, redis: redisStatus });
      },
    },
  ];
}
