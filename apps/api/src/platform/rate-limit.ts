import type { Redis } from 'ioredis';
import { RateLimiterMemory, RateLimiterRedis, RateLimiterRes } from 'rate-limiter-flexible';
import { RateLimitedError } from './errors';

/** Counts in Redis, or in this process's memory while Redis is unavailable. */
export function createLimiter(
  redis: Redis,
  options: { name: string; points: number; windowSeconds: number },
) {
  const limits = {
    keyPrefix: `rate:${options.name}`,
    points: options.points,
    duration: options.windowSeconds,
  };
  const limiter = new RateLimiterRedis({
    ...limits,
    storeClient: redis,
    insuranceLimiter: new RateLimiterMemory(limits),
  });

  return {
    async consume(key: string): Promise<void> {
      try {
        await limiter.consume(key);
      } catch (error) {
        if (!(error instanceof RateLimiterRes)) throw error;
        throw new RateLimitedError(Math.max(1, Math.ceil(error.msBeforeNext / 1000)));
      }
    },
    async reset(key: string): Promise<void> {
      await limiter.delete(key);
    },
  };
}
