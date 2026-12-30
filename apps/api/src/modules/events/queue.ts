import { Queue, Worker } from 'bullmq';
import type { Logger } from 'pino';
import type { Metrics } from '../../platform/metrics';
import { connectPatientRedis, connectRedis } from '../../platform/redis';
import { storeEventSchema, type EventQueue, type StoreEvent } from './outbox';

const QUEUE_NAME = 'events';

interface QueueOptions {
  redisUrl: string;
  prefix: string;
  logger: Logger;
}

export function openEventQueue({ redisUrl, prefix, logger }: QueueOptions) {
  // Publishing happens inside a database transaction, so it must never hang.
  const redis = connectRedis(redisUrl, logger, { commandTimeout: 5_000 });
  let queue: Queue | undefined;

  function openQueue(): Queue {
    const opened = new Queue(QUEUE_NAME, {
      connection: redis,
      prefix,
      defaultJobOptions: {
        // One second, then two, four and so on: about nine hours in all.
        attempts: 15,
        backoff: { type: 'exponential', delay: 1_000 },
        removeOnComplete: { count: 1_000 },
        removeOnFail: { age: 7 * 24 * 60 * 60 },
      },
    });
    opened.on('error', (error) => logger.warn({ err: error }, 'Event queue problem'));
    return opened;
  }

  return {
    isReady: () => redis.status === 'ready',
    async publish(events) {
      if (!this.isReady()) throw new Error('The event queue is not reachable');
      queue ??= openQueue();
      try {
        // The event ID is the job ID, so an event still in the queue is not added again.
        await queue.addBulk(
          events.map(({ id, type, payload }) => ({
            name: type,
            data: payload,
            opts: { jobId: id },
          })),
        );
      } catch (error) {
        // BullMQ never recovers from a handshake that was cut off, so the next try starts over.
        void queue.close().catch(() => {});
        queue = undefined;
        throw error;
      }
    },
    async close() {
      await queue?.close();
      redis.disconnect();
    },
  } satisfies EventQueue & { close: () => Promise<void> };
}

/** Reacts to events. It may see the same one more than once and must not mind. */
export type Consumer = (event: StoreEvent) => Promise<void>;

/**
 * Hands every event to every consumer. If one fails, the event is retried for all
 * of them, but a failing consumer never keeps the others from seeing it.
 */
export function startEventWorker(
  options: QueueOptions & { metrics: Metrics; consumers: Consumer[] },
) {
  const { redisUrl, prefix, logger, metrics, consumers } = options;
  const redis = connectPatientRedis(redisUrl, logger);
  const worker = new Worker(
    QUEUE_NAME,
    async (job) => {
      const event = storeEventSchema.parse({
        id: job.id,
        type: job.name,
        payload: job.data as unknown,
      });
      const results = await Promise.allSettled(consumers.map((consume) => consume(event)));
      const failures = results.filter((result) => result.status === 'rejected');
      if (failures.length > 0) {
        throw new AggregateError(
          failures.map((failure) => failure.reason as unknown),
          'An event consumer failed',
        );
      }
    },
    {
      connection: redis,
      prefix,
      concurrency: 10,
      // How soon another worker takes over events held by one that died.
      lockDuration: 5_000,
      stalledInterval: 2_500,
      // By default an event is given up after its worker dies twice, which would lose it.
      maxStalledCount: 1_000,
    },
  );
  worker.on('error', (error) => logger.warn({ err: error }, 'Event worker problem'));
  worker.on('completed', (job) => metrics.events.inc({ type: job.name, result: 'done' }));
  worker.on('failed', (job, error) => {
    metrics.events.inc({ type: job?.name ?? 'unknown', result: 'failed' });
    const isFinal = job !== undefined && job.attemptsMade >= (job.opts.attempts ?? 1);
    logger[isFinal ? 'error' : 'warn'](
      { err: error, eventId: job?.id, attempt: job?.attemptsMade },
      isFinal ? 'Gave up on an event; it is kept in the failed queue' : 'Event failed; will retry',
    );
  });

  return {
    async close() {
      await worker.close();
      redis.disconnect();
    },
  };
}
