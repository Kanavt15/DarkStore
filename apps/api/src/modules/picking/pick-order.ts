import type { ResolveItem } from '@darkstore/contracts';
import { orderItems, pickBatches, type Database, type Transaction } from '@darkstore/db';
import { asc, eq, sql } from 'drizzle-orm';
import { HttpError } from '../../platform/errors';
import { consumeStock } from '../inventory/stock';
import { lockOrder, transitionOrder, type Actor, type LockedOrder } from '../orders/transitions';
import { lockPayment, requestFullRefund, requestMissingItemsRefund } from '../payments/apply-event';
import { closeBatchWhenDone } from './batches';
import type { Picker } from './work';

const notFound = () =>
  new HttpError(404, 'ORDER_NOT_FOUND', 'There is no such order in your store');
const actor = (picker: Picker): Actor => ({ type: 'PICKER', id: picker.id });

async function isPickedBy(tx: Transaction, order: LockedOrder, picker: Picker): Promise<boolean> {
  if (!order.batchId) return false;
  const [batch] = await tx
    .select({ pickerId: pickBatches.pickerId })
    .from(pickBatches)
    .where(eq(pickBatches.id, order.batchId));
  return batch?.pickerId === picker.id;
}

/** Locks an order this picker has taken. Anyone else's looks like it does not exist. */
async function lockOwnOrder(tx: Transaction, orderId: string, picker: Picker) {
  const order = await lockOrder(tx, orderId);
  if (!order || !(await isPickedBy(tx, order, picker))) throw notFound();
  return order;
}

/** Gives a waiting order to a picker. Repeating it after a lost reply is fine. */
export async function acceptOrder(db: Database, picker: Picker, orderId: string): Promise<void> {
  await db.transaction(async (tx) => {
    const order = await lockOrder(tx, orderId);
    if (order?.storeId !== picker.storeId) throw notFound();
    if (order.status === 'PICKING' && (await isPickedBy(tx, order, picker))) return;
    if (order.status !== 'PAID') {
      throw new HttpError(409, 'ORDER_NOT_WAITING', 'This order was taken or cancelled');
    }
    // A unique index allows each picker one active trip, even if two requests race.
    const [batch] = await tx
      .insert(pickBatches)
      .values({ storeId: picker.storeId, pickerId: picker.id })
      .onConflictDoNothing()
      .returning({ id: pickBatches.id });
    if (!batch) {
      throw new HttpError(409, 'ALREADY_PICKING', 'Finish the order you are picking first');
    }
    await transitionOrder(tx, order, 'PICKING', {
      actor: actor(picker),
      set: { batchId: batch.id },
    });
  });
}

/** Saves how much of an item was found. It can be corrected until the order is packed. */
export async function resolveItem(
  db: Database,
  picker: Picker,
  itemId: string,
  { pickedQty, missingQty }: ResolveItem,
): Promise<void> {
  await db.transaction(async (tx) => {
    const [item] = await tx.select().from(orderItems).where(eq(orderItems.id, itemId));
    if (!item) throw notFound();
    const order = await lockOwnOrder(tx, item.orderId, picker);
    if (order.status !== 'PICKING') {
      throw new HttpError(409, 'PICK_CLOSED', 'This order is no longer being picked');
    }
    if (pickedQty + missingQty !== item.qty) {
      throw new HttpError(400, 'WRONG_QUANTITY', `Found and missing must add up to ${item.qty}`);
    }
    await tx
      .update(orderItems)
      .set({ pickedQty, missingQty, resolvedAt: sql`now()` })
      .where(eq(orderItems.id, itemId));
  });
}

/**
 * Finishes an order. Its stock leaves the books and missing items are refunded in
 * the same transaction. If nothing at all was found, the order is cancelled.
 */
export async function packOrder(db: Database, picker: Picker, orderId: string): Promise<void> {
  await db.transaction(async (tx) => {
    const order = await lockOwnOrder(tx, orderId, picker);
    // Already packed by an earlier try, or cancelled meanwhile: nothing left to do.
    if (order.status !== 'PICKING') return;

    const items = await tx
      .select()
      .from(orderItems)
      .where(eq(orderItems.orderId, orderId))
      .orderBy(asc(orderItems.productId));
    const open = items.filter((item) => item.resolvedAt === null);
    if (open.length > 0) {
      throw new HttpError(409, 'ITEMS_LEFT', `${open.length} items still need an answer`);
    }

    const hasGoods = items.some((item) => item.pickedQty > 0);
    const missingPaise = items.reduce(
      (total, item) => total + item.missingQty * item.unitPricePaise,
      0,
    );
    const reason = hasGoods ? undefined : 'Nothing in the order could be found';
    await transitionOrder(tx, order, hasGoods ? 'PACKED' : 'CANCELLED', {
      actor: actor(picker),
      reason,
    });
    await closeBatchWhenDone(tx, order.batchId!, 'COMPLETED');

    const payment = await lockPayment(tx, orderId);
    if (reason) await requestFullRefund(tx, payment, reason);
    else if (missingPaise > 0) await requestMissingItemsRefund(tx, payment, missingPaise);

    await consumeStock(tx, order, items, picker.id);
  });
}
