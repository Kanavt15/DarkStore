import {
  idempotencyKeys,
  outbox,
  processedEvents,
  refreshTokens,
  type Database,
} from '@darkstore/db';
import { lt, sql } from 'drizzle-orm';

const olderThan = (days: number) => sql`now() - ${days} * interval '1 day'`;

/**
 * Deletes rows that only exist to survive crashes and repeats, once no repeat can come any
 * more. What happened to orders, stock and money is never deleted.
 */
export async function tidyUp(db: Database): Promise<number> {
  const deleted = [
    // Events that were never sent have no date here, so they stay.
    await db.delete(outbox).where(lt(outbox.publishedAt, olderThan(7))),
    // Far longer than the queue goes on retrying an event, or keeps one it gave up on.
    await db.delete(processedEvents).where(lt(processedEvents.processedAt, olderThan(30))),
    await db.delete(idempotencyKeys).where(lt(idempotencyKeys.createdAt, olderThan(7))),
    await db.delete(refreshTokens).where(lt(refreshTokens.expiresAt, olderThan(1))),
  ];
  return deleted.reduce((total, result) => total + (result.rowCount ?? 0), 0);
}
