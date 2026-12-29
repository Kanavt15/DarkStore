import { orders, type Database } from '@darkstore/db';
import { and, asc, eq, lte, sql } from 'drizzle-orm';
import { releaseStock } from '../inventory/stock';
import { lockOrder, SYSTEM, transitionOrder } from './transitions';

const BATCH = 100;

/**
 * Expires unpaid orders whose hold has run out and gives their stock back.
 * Several workers may run this at once: an order someone else has locked is
 * skipped, and its status is checked again after locking.
 */
export async function expireUnpaidOrders(db: Database): Promise<number> {
  const isDue = and(
    eq(orders.status, 'PENDING_PAYMENT'),
    lte(orders.reservationExpiresAt, sql`now()`),
  );
  const due = await db
    .select({ id: orders.id })
    .from(orders)
    .where(isDue)
    .orderBy(asc(orders.reservationExpiresAt))
    .limit(BATCH);

  let expired = 0;
  for (const { id } of due) {
    await db.transaction(async (tx) => {
      const order = await lockOrder(tx, id, { skipLocked: true });
      if (order?.status !== 'PENDING_PAYMENT') return;
      await transitionOrder(tx, order, 'EXPIRED', {
        actor: SYSTEM,
        reason: 'Not paid in time',
      });
      await releaseStock(tx, order);
      expired++;
    });
  }
  return expired;
}
