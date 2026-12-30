import {
  hourlyDemand,
  orderItems,
  orders,
  processedEvents,
  type Database,
  type Transaction,
} from '@darkstore/db';
import { and, asc, eq, sql } from 'drizzle-orm';
import type { Consumer } from './queue';

/** Claims an event for a consumer. False means its effects are already saved. */
async function claimEvent(tx: Transaction, consumer: string, eventId: string): Promise<boolean> {
  const claimed = await tx
    .insert(processedEvents)
    .values({ consumer, eventId })
    .onConflictDoNothing()
    .returning({ eventId: processedEvents.eventId });
  return claimed.length > 0;
}

/**
 * Counts paid units per product and hour (UTC), which forecasts are built from.
 * The claim and the count are one transaction, so a repeated event adds nothing.
 */
export const demandConsumer =
  (db: Database): Consumer =>
  async (event) => {
    if (event.type !== 'order.status_changed' || event.payload.status !== 'PAID') return;
    // Handed back by its picker, so it was counted when the customer paid.
    if (event.payload.from === 'PICKING') return;
    await db.transaction(async (tx) => {
      if (!(await claimEvent(tx, 'demand', event.id))) return;
      await tx
        .insert(hourlyDemand)
        .select(
          tx
            .select({
              storeId: orders.storeId,
              productId: orderItems.productId,
              hour: sql<Date>`date_trunc('hour', ${orders.paidAt}, 'UTC')`.as('hour'),
              source: sql<'ORDERS'>`'ORDERS'::demand_source`.as('source'),
              units: orderItems.qty,
            })
            .from(orderItems)
            .innerJoin(orders, eq(orders.id, orderItems.orderId))
            .where(and(eq(orders.id, event.payload.orderId), eq(orders.isSimulated, false)))
            // The same order everywhere, so two events cannot wait for each other.
            .orderBy(asc(orderItems.productId)),
        )
        .onConflictDoUpdate({
          target: [
            hourlyDemand.storeId,
            hourlyDemand.productId,
            hourlyDemand.hour,
            hourlyDemand.source,
          ],
          set: { units: sql`${hourlyDemand.units} + excluded.units` },
        });
    });
  };
