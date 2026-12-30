import type { ResolveItem } from '@darkstore/contracts';
import {
  inventory,
  orderItems,
  pickBatches,
  shelves,
  stores,
  type Database,
  type Transaction,
} from '@darkstore/db';
import { fitsOneTrip, planTrip } from '@darkstore/routing';
import { and, arrayContains, asc, eq, inArray, isNull, sql } from 'drizzle-orm';
import { HttpError } from '../../platform/errors';
import { recordEvent } from '../events/outbox';
import { consumeStock } from '../inventory/stock';
import { lockOrder, transitionOrder, type Actor, type LockedOrder } from '../orders/transitions';
import { lockPayment, requestFullRefund, requestMissingItemsRefund } from '../payments/apply-event';
import { closeBatchWhenDone } from './batches';
import { leaveTrip } from './leave-trip';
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

/**
 * Sends a picker out for one or more waiting orders. Orders that were taken or cancelled
 * in the meantime are left out. Repeating the request after a lost reply is fine.
 */
export async function startTrip(db: Database, picker: Picker, orderIds: string[]): Promise<void> {
  await db.transaction(async (tx) => {
    const waiting: LockedOrder[] = [];
    // Always in ID order, so two pickers after the same orders cannot wait for each other.
    for (const orderId of [...orderIds].sort()) {
      const order = await lockOrder(tx, orderId);
      if (order?.storeId !== picker.storeId) throw notFound();
      if (order.status === 'PICKING' && (await isPickedBy(tx, order, picker))) return;
      if (order.status === 'PAID') waiting.push(order);
    }
    if (waiting.length === 0) {
      throw new HttpError(409, 'ORDER_NOT_WAITING', 'This order was taken or cancelled');
    }

    const plan = await planOrders(tx, picker.storeId, waiting);
    // A unique index allows each picker one active trip, even if two requests race.
    const [batch] = await tx
      .insert(pickBatches)
      .values({ ...plan, storeId: picker.storeId, pickerId: picker.id })
      .onConflictDoNothing()
      .returning({ id: pickBatches.id });
    if (!batch) {
      throw new HttpError(409, 'ALREADY_PICKING', 'Finish the trip you are on first');
    }
    for (const order of waiting) {
      await transitionOrder(tx, order, 'PICKING', {
        actor: actor(picker),
        set: { batchId: batch.id },
      });
    }
  });
}

async function planOrders(tx: Transaction, storeId: string, waiting: LockedOrder[]) {
  const [store] = await tx
    .select({ layout: stores.layout })
    .from(stores)
    .where(eq(stores.id, storeId));
  const lines = await tx
    .select({
      orderId: orderItems.orderId,
      qty: orderItems.qty,
      isOpen: isNull(orderItems.resolvedAt).mapWith(Boolean),
      itemId: orderItems.id,
      shelfId: shelves.id,
      cell: { x: shelves.accessX, y: shelves.accessY },
    })
    .from(orderItems)
    .innerJoin(
      inventory,
      and(eq(inventory.storeId, storeId), eq(inventory.productId, orderItems.productId)),
    )
    .innerJoin(shelves, eq(shelves.id, inventory.shelfId))
    .where(
      inArray(
        orderItems.orderId,
        waiting.map((order) => order.id),
      ),
    )
    .orderBy(asc(orderItems.position));

  const byAge = [...waiting].sort((a, b) => a.paidAt!.getTime() - b.paidAt!.getTime());
  const linesOf = byAge.map(({ id }) => lines.filter((line) => line.orderId === id));
  const units = linesOf.map((items) => items.reduce((total, { qty }) => total + qty, 0));
  if (!fitsOneTrip(units)) {
    throw new HttpError(400, 'TRIP_TOO_BIG', 'Those orders are too much for one trip');
  }
  // What is in the bag of an order that was handed back does not have to be fetched again.
  const { stops, ...distances } = planTrip(
    store!.layout,
    linesOf.map((items) => items.filter((item) => item.isOpen)),
  );
  return {
    ...distances,
    orderIds: byAge.map((order) => order.id),
    route: stops.map(({ shelfId, itemIds }) => ({ shelfId, itemIds })),
  };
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
    await recordEvent(tx, 'order.item_checked', order);
  });
}

/**
 * Gives an order back to the queue. Nothing the picker has answered for is lost: the bag
 * waits at the packing station, where every trip begins, and the next picker goes on from
 * there. A repeated request changes nothing, whoever has the order by then.
 */
export async function handBackOrder(db: Database, picker: Picker, orderId: string): Promise<void> {
  await db.transaction(async (tx) => {
    const order = await lockOrder(tx, orderId);
    if (!order) throw notFound();
    if (!(await isPickedBy(tx, order, picker))) {
      if (await hadOnTrip(tx, orderId, picker)) return;
      throw notFound();
    }
    if (order.status !== 'PICKING') {
      throw new HttpError(409, 'PICK_CLOSED', 'This order is no longer being picked');
    }
    await leaveTrip(tx, order, () =>
      transitionOrder(tx, order, 'PAID', {
        actor: actor(picker),
        reason: 'Handed back by the picker',
        set: { batchId: null },
      }),
    );
  });
}

async function hadOnTrip(tx: Transaction, orderId: string, picker: Picker): Promise<boolean> {
  const [batch] = await tx
    .select({ id: pickBatches.id })
    .from(pickBatches)
    .where(and(eq(pickBatches.pickerId, picker.id), arrayContains(pickBatches.orderIds, [orderId])))
    .limit(1);
  return batch !== undefined;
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
