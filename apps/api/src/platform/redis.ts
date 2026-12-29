import { Redis, type RedisOptions } from 'ioredis';
import type { Logger } from 'pino';

/** For requests that should fail at once during an outage, so callers can fall back. */
export function connectRedis(url: string, logger: Logger, options: RedisOptions = {}): Redis {
  const redis = new Redis(url, {
    maxRetriesPerRequest: 1,
    enableOfflineQueue: false,
    ...options,
  });
  redis.on('error', (error: Error) => logger.warn({ err: error }, 'Redis connection problem'));
  return redis;
}

/** For listeners and queue workers, which should wait for Redis to come back. */
export const connectPatientRedis = (url: string, logger: Logger): Redis =>
  connectRedis(url, logger, { maxRetriesPerRequest: null, enableOfflineQueue: true });
