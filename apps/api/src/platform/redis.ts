import { Redis } from 'ioredis';
import type { Logger } from 'pino';

export function connectRedis(url: string, logger: Logger, options: { keyPrefix?: string } = {}) {
  const redis = new Redis(url, {
    ...options,
    // Fail fast during an outage, so callers can fall back instead of hanging.
    maxRetriesPerRequest: 1,
    enableOfflineQueue: false,
  });
  redis.on('error', (error: Error) => logger.warn({ err: error }, 'Redis connection problem'));
  return redis;
}
