import { pickBatches, type Transaction } from '@darkstore/db';
import { and, eq, sql } from 'drizzle-orm';

/** Orders of one trip are locked one by one, so changes to the trip itself need this too. */
export async function lockBatch(tx: Transaction, batchId: string): Promise<void> {
  await tx
    .select({ id: pickBatches.id })
    .from(pickBatches)
    .where(eq(pickBatches.id, batchId))
    .for('update');
}

/**
 * Ends a picker's trip once none of its orders is still being picked. Call it
 * after changing the order's status, and before locking its payment or stock.
 * A trip counts as cancelled only if nothing on it was packed.
 */
export async function closeBatchWhenDone(
  tx: Transaction,
  batchId: string,
  status: 'COMPLETED' | 'CANCELLED',
): Promise<void> {
  // Locked by itself first, so that two orders finishing together see each other's change.
  await lockBatch(tx, batchId);
  await tx
    .update(pickBatches)
    .set({
      status: sql`CASE WHEN EXISTS (
        SELECT 1 FROM orders
        WHERE orders.batch_id = ${batchId}
          AND orders.status IN ('PACKED', 'OUT_FOR_DELIVERY', 'DELIVERED')
      ) THEN 'COMPLETED' ELSE ${status} END::pick_batch_status`,
      completedAt: sql`now()`,
    })
    .where(
      and(
        eq(pickBatches.id, batchId),
        eq(pickBatches.status, 'ACTIVE'),
        sql`NOT EXISTS (SELECT 1 FROM orders WHERE orders.batch_id = ${batchId} AND orders.status = 'PICKING')`,
      ),
    );
}
