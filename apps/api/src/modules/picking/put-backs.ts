import type { PutBack } from '@darkstore/contracts';
import {
  inventory,
  orderItems,
  putBacks,
  shelves,
  type Database,
  type Queryable,
  type Transaction,
} from '@darkstore/db';
import { and, asc, eq, gt, isNull, sql } from 'drizzle-orm';
import { HttpError } from '../../platform/errors';
import { recordFloorEvent } from '../events/outbox';
import type { Picker } from './work';

const LIST_LIMIT = 20;

/** Notes that a cancelled order's items are in a bag, unless none were picked yet. */
export async function askToPutBack(
  tx: Transaction,
  order: { id: string; storeId: string },
): Promise<void> {
  const [picked] = await tx
    .select({ id: orderItems.id })
    .from(orderItems)
    .where(and(eq(orderItems.orderId, order.id), gt(orderItems.pickedQty, 0)))
    .limit(1);
  if (picked) await tx.insert(putBacks).values({ orderId: order.id, storeId: order.storeId });
}

/** What is waiting to go back on the shelves of a store, the oldest first. */
export async function listPutBacks(
  db: Queryable,
  storeId: string,
): Promise<Omit<PutBack, 'bag'>[]> {
  const open = db
    .select({ orderId: putBacks.orderId, createdAt: putBacks.createdAt })
    .from(putBacks)
    .where(and(eq(putBacks.storeId, storeId), isNull(putBacks.doneAt)))
    .orderBy(asc(putBacks.createdAt), asc(putBacks.orderId))
    .limit(LIST_LIMIT)
    .as('open');
  const rows = await db
    .select({
      orderId: open.orderId,
      name: orderItems.name,
      unit: orderItems.unit,
      shelfCode: shelves.code,
      qty: orderItems.pickedQty,
    })
    .from(open)
    .innerJoin(orderItems, and(eq(orderItems.orderId, open.orderId), gt(orderItems.pickedQty, 0)))
    .innerJoin(
      inventory,
      and(eq(inventory.storeId, storeId), eq(inventory.productId, orderItems.productId)),
    )
    .innerJoin(shelves, eq(shelves.id, inventory.shelfId))
    .orderBy(asc(open.createdAt), asc(open.orderId), asc(shelves.code), asc(orderItems.position));

  const list = new Map<string, Omit<PutBack, 'bag'>>();
  for (const { orderId, ...item } of rows) {
    const entry = list.get(orderId) ?? { orderId, items: [] };
    entry.items.push(item);
    list.set(orderId, entry);
  }
  return [...list.values()];
}

/** Any picker of the store may do it. A second one, or a repeated request, changes nothing. */
export async function finishPutBack(db: Database, picker: Picker, orderId: string): Promise<void> {
  await db.transaction(async (tx) => {
    const own = and(eq(putBacks.orderId, orderId), eq(putBacks.storeId, picker.storeId));
    const done = await tx
      .update(putBacks)
      .set({ doneAt: sql`now()`, doneBy: picker.id })
      .where(and(own, isNull(putBacks.doneAt)))
      .returning({ orderId: putBacks.orderId });
    if (done.length > 0) {
      await recordFloorEvent(tx, 'put_back.done', picker.storeId);
      return;
    }
    const [known] = await tx.select({ orderId: putBacks.orderId }).from(putBacks).where(own);
    if (!known) {
      throw new HttpError(404, 'PUT_BACK_NOT_FOUND', 'There is nothing to put back for this order');
    }
  });
}
