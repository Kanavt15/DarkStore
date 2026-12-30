import { ORDER_STATUSES, type OrderStatus } from '@darkstore/contracts';
import { outbox, type Database, type orders, type Transaction } from '@darkstore/db';
import { asc, inArray, isNull, sql } from 'drizzle-orm';
import { z } from 'zod';

const RELAY_BATCH = 100;

const orderEventSchema = z.object({
  id: z.uuid(),
  /** Refunds move on, and items get checked, while the order keeps its status. */
  type: z.enum(['order.status_changed', 'order.refund_changed', 'order.item_checked']),
  payload: z.object({
    orderId: z.uuid(),
    storeId: z.uuid(),
    customerId: z.uuid(),
    version: z.int(),
    status: z.enum(ORDER_STATUSES),
    /** The status before, if that is what changed. */
    from: z.enum(ORDER_STATUSES).nullish(),
  }),
});
const floorEventSchema = <Type extends string>(type: Type) =>
  z.object({
    id: z.uuid(),
    type: z.literal(type),
    payload: z.object({ storeId: z.uuid() }),
  });
export const storeEventSchema = z.discriminatedUnion('type', [
  orderEventSchema,
  /** Units arrived or were counted. */
  floorEventSchema('stock.changed'),
  /** A cancelled order's items are back on their shelves. */
  floorEventSchema('put_back.done'),
]);
export type StoreEvent = z.infer<typeof storeEventSchema>;
type OrderEvent = z.infer<typeof orderEventSchema>;
type FloorEvent = Exclude<StoreEvent, OrderEvent>;

/** Saves an event with the change that caused it, so either both survive a crash or neither. */
export async function recordEvent(
  tx: Transaction,
  type: OrderEvent['type'],
  order: Pick<typeof orders.$inferSelect, 'id' | 'storeId' | 'customerId' | 'version' | 'status'>,
  from?: OrderStatus | null,
): Promise<void> {
  const payload: OrderEvent['payload'] = {
    orderId: order.id,
    storeId: order.storeId,
    customerId: order.customerId,
    version: order.version,
    status: order.status,
    from,
  };
  await tx.insert(outbox).values({ type, aggregateId: order.id, payload });
}

/** The same for a change that concerns the whole store. */
export async function recordFloorEvent(
  tx: Transaction,
  type: FloorEvent['type'],
  storeId: string,
): Promise<void> {
  const payload: FloorEvent['payload'] = { storeId };
  await tx.insert(outbox).values({ type, aggregateId: storeId, payload });
}

export interface EventQueue {
  /** False while Redis is away. Events then wait in Postgres. */
  isReady: () => boolean;
  publish: (events: { id: string; type: string; payload: unknown }[]) => Promise<void>;
}

/**
 * Moves saved events to the queue. A row is marked only after the queue has it,
 * so a crash in between sends it twice and never zero times; consumers cope with
 * repeats. Several relays can run at once, each taking different rows.
 */
export async function relayOutbox(db: Database, queue: EventQueue): Promise<number> {
  let total = 0;
  let sent: number;
  do {
    if (!queue.isReady()) return total;
    sent = await db.transaction(async (tx) => {
      const rows = await tx
        .select({ row: outbox.id, id: outbox.eventId, type: outbox.type, payload: outbox.payload })
        .from(outbox)
        .where(isNull(outbox.publishedAt))
        .orderBy(asc(outbox.id))
        .limit(RELAY_BATCH)
        .for('update', { skipLocked: true });
      if (rows.length === 0) return 0;
      await queue.publish(rows.map(({ id, type, payload }) => ({ id, type, payload })));
      await tx
        .update(outbox)
        .set({ publishedAt: sql`now()` })
        .where(
          inArray(
            outbox.id,
            rows.map(({ row }) => row),
          ),
        );
      return rows.length;
    });
    total += sent;
  } while (sent === RELAY_BATCH);
  return total;
}
