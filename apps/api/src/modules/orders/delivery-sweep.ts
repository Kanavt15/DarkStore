import type { OrderStatus } from '@darkstore/contracts';
import { orderEvents, orders, type Database } from '@darkstore/db';
import { and, asc, eq, lte, sql } from 'drizzle-orm';
import { lockOrder, SYSTEM, transitionOrder } from './transitions';

const BATCH = 100;

/** Moves orders on once they have spent long enough in a status. */
async function advance(
  db: Database,
  step: { from: OrderStatus; to: OrderStatus; afterSeconds: number },
): Promise<number> {
  const due = await db
    .select({ id: orders.id })
    .from(orders)
    // The event with the order's current version says when it got this status.
    .innerJoin(
      orderEvents,
      and(eq(orderEvents.orderId, orders.id), eq(orderEvents.version, orders.version)),
    )
    .where(
      and(
        // Written out so that Postgres can match it to the partial index.
        sql`${orders.status} IN ('PACKED', 'OUT_FOR_DELIVERY')`,
        eq(orders.status, step.from),
        lte(orderEvents.createdAt, sql`now() - ${step.afterSeconds} * interval '1 second'`),
      ),
    )
    .orderBy(asc(orderEvents.createdAt))
    .limit(BATCH);

  let moved = 0;
  for (const { id } of due) {
    await db.transaction(async (tx) => {
      const order = await lockOrder(tx, id, { skipLocked: true });
      if (order?.status !== step.from) return;
      await transitionOrder(tx, order, step.to, { actor: SYSTEM, reason: 'Simulated delivery' });
      moved++;
    });
  }
  return moved;
}

/** Stands in for riders, which this project does not have. */
export async function simulateDelivery(
  db: Database,
  config: { DISPATCH_AFTER_SECONDS: number; DELIVER_AFTER_SECONDS: number },
): Promise<number> {
  const delivered = await advance(db, {
    from: 'OUT_FOR_DELIVERY',
    to: 'DELIVERED',
    afterSeconds: config.DELIVER_AFTER_SECONDS,
  });
  const dispatched = await advance(db, {
    from: 'PACKED',
    to: 'OUT_FOR_DELIVERY',
    afterSeconds: config.DISPATCH_AFTER_SECONDS,
  });
  return delivered + dispatched;
}
