import { outbox, type Database } from '@darkstore/db';
import { count, isNull, sql } from 'drizzle-orm';
import type { Metrics } from '../../platform/metrics';

/** Events waiting to be sent out. A growing number means that screens and forecasts lag. */
async function readBacklog(db: Database): Promise<{ total: number; oldestSeconds: number }> {
  const [row] = await db
    .select({
      total: count(),
      oldestSeconds:
        sql<number>`coalesce(extract(epoch FROM now() - min(${outbox.createdAt})), 0)`.mapWith(
          Number,
        ),
    })
    .from(outbox)
    .where(isNull(outbox.publishedAt));
  return row!;
}

export function watchBacklog(db: Database, metrics: Metrics): void {
  metrics.watch(
    'outbox_waiting_events',
    'Events not sent out yet',
    async () => (await readBacklog(db)).total,
  );
  metrics.watch(
    'outbox_oldest_event_seconds',
    'Age of the oldest event not sent out',
    async () => (await readBacklog(db)).oldestSeconds,
  );
}
