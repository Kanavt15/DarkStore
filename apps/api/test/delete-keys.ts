import { pino } from 'pino';
import { connectRedis } from '../src/platform/redis';

/** Empties one deployment's part of Redis. Queues never expire by themselves. */
export async function deleteKeys(redisUrl: string, prefix: string): Promise<void> {
  const redis = connectRedis(redisUrl, pino({ level: 'silent' }), { enableOfflineQueue: true });
  for await (const keys of redis.scanStream({ match: `${prefix}:*`, count: 1_000 })) {
    if ((keys as string[]).length > 0) await redis.unlink(keys as string[]);
  }
  redis.disconnect();
}
