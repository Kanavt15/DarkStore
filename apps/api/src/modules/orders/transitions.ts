import { canTransition, type OrderStatus } from '@darkstore/contracts';
import { orderEvents, orders, outbox, type Transaction } from '@darkstore/db';
import { and, eq } from 'drizzle-orm';
import { HttpError } from '../../platform/errors';

export type Order = typeof orders.$inferSelect;

declare const locked: unique symbol;
/** An order read under a row lock in the current transaction, so its status cannot change. */
export type LockedOrder = Order & { readonly [locked]: true };

export interface Actor {
  type: 'CUSTOMER' | 'PICKER' | 'MANAGER' | 'SYSTEM';
  id?: string;
}
export const SYSTEM: Actor = { type: 'SYSTEM' };

/** Locks the order. Always lock it before its payment, and both before any stock. */
export async function lockOrder(
  tx: Transaction,
  orderId: string,
  options: { skipLocked?: boolean } = {},
): Promise<LockedOrder | undefined> {
  const [order] = await tx
    .select()
    .from(orders)
    .where(eq(orders.id, orderId))
    .for('update', options.skipLocked ? { skipLocked: true } : {});
  return order as LockedOrder | undefined;
}

/** History and outbox rows are written with the change itself, so neither can be lost. */
async function recordStatus(
  tx: Transaction,
  order: Order,
  change: { from: OrderStatus | null; actor: Actor; reason?: string },
): Promise<void> {
  await tx.insert(orderEvents).values({
    orderId: order.id,
    version: order.version,
    fromStatus: change.from,
    toStatus: order.status,
    actorType: change.actor.type,
    actorId: change.actor.id,
    reason: change.reason,
  });
  await tx.insert(outbox).values({
    type: 'order.status_changed',
    aggregateId: order.id,
    payload: {
      orderId: order.id,
      storeId: order.storeId,
      customerId: order.customerId,
      version: order.version,
      status: order.status,
    },
  });
}

export async function createOrder(
  tx: Transaction,
  values: typeof orders.$inferInsert,
  actor: Actor,
): Promise<LockedOrder> {
  const [order] = await tx.insert(orders).values(values).returning();
  await recordStatus(tx, order!, { from: null, actor });
  return order as LockedOrder;
}

/** The only way an order's status changes. */
export async function transitionOrder(
  tx: Transaction,
  order: LockedOrder,
  to: OrderStatus,
  change: { actor: Actor; reason?: string; set?: Partial<Pick<Order, 'paidAt' | 'promisedAt'>> },
): Promise<LockedOrder> {
  if (!canTransition(order.status, to)) {
    throw new HttpError(
      409,
      'INVALID_TRANSITION',
      `An order that is ${order.status} cannot become ${to}`,
    );
  }
  const [updated] = await tx
    .update(orders)
    .set({ ...change.set, status: to, version: order.version + 1 })
    .where(and(eq(orders.id, order.id), eq(orders.version, order.version)))
    .returning();
  if (!updated) throw new Error(`Order ${order.id} changed while it was locked`);
  await recordStatus(tx, updated, { from: order.status, ...change });
  return updated as LockedOrder;
}
