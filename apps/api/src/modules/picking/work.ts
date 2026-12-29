import type { PickerWork } from '@darkstore/contracts';
import {
  inventory,
  orderItems,
  orders,
  pickBatches,
  shelves,
  stores,
  type Database,
} from '@darkstore/db';
import { and, asc, count, desc, eq, sql } from 'drizzle-orm';
import { HttpError } from '../../platform/errors';

const QUEUE_LIMIT = 50;

export interface Picker {
  id: string;
  storeId: string;
}

/** What one picker sees: their trip, if they are on one, and the orders waiting. */
export async function describeWork(db: Database, picker: Picker): Promise<PickerWork> {
  const [[store], [lastBatch], waiting] = await Promise.all([
    db
      .select({ id: stores.id, name: stores.name })
      .from(stores)
      .where(eq(stores.id, picker.storeId)),
    db
      .select({ id: pickBatches.id, status: pickBatches.status })
      .from(pickBatches)
      .where(eq(pickBatches.pickerId, picker.id))
      .orderBy(desc(pickBatches.createdAt))
      .limit(1),
    db
      .select({
        id: orders.id,
        promisedAt: orders.promisedAt,
        lineCount: count(),
        unitCount: sql<number>`sum(${orderItems.qty})`.mapWith(Number),
      })
      .from(orders)
      .innerJoin(orderItems, eq(orderItems.orderId, orders.id))
      .where(and(eq(orders.storeId, picker.storeId), eq(orders.status, 'PAID')))
      .groupBy(orders.id)
      .orderBy(asc(orders.paidAt), asc(orders.id))
      .limit(QUEUE_LIMIT),
  ]);
  if (!store) throw new HttpError(404, 'STORE_NOT_FOUND', 'Your store no longer exists');

  return {
    store,
    pick: lastBatch?.status === 'ACTIVE' ? await describeTrip(db, lastBatch.id) : null,
    cancelledOrderIds:
      lastBatch?.status === 'CANCELLED' ? await ordersCalledOff(db, lastBatch.id) : [],
    waiting: waiting.map((order) => ({ ...order, promisedAt: order.promisedAt!.toISOString() })),
  };
}

async function describeTrip(db: Database, batchId: string): Promise<PickerWork['pick']> {
  const lines = await db
    .select({
      promisedAt: orders.promisedAt,
      resolvedAt: orderItems.resolvedAt,
      item: {
        id: orderItems.id,
        orderId: orderItems.orderId,
        name: orderItems.name,
        unit: orderItems.unit,
        shelfCode: shelves.code,
        qty: orderItems.qty,
        pickedQty: orderItems.pickedQty,
        missingQty: orderItems.missingQty,
      },
    })
    .from(orders)
    .innerJoin(orderItems, eq(orderItems.orderId, orders.id))
    .innerJoin(
      inventory,
      and(eq(inventory.storeId, orders.storeId), eq(inventory.productId, orderItems.productId)),
    )
    .innerJoin(shelves, eq(shelves.id, inventory.shelfId))
    .where(and(eq(orders.batchId, batchId), eq(orders.status, 'PICKING')))
    .orderBy(asc(shelves.code), asc(orderItems.name), asc(orderItems.id));
  // The last order can be packed or cancelled between the two queries.
  if (lines.length === 0) return null;

  const promises = new Map(lines.map(({ item, promisedAt }) => [item.orderId, promisedAt!]));
  return {
    id: batchId,
    orders: [...promises].map(([id, promisedAt]) => ({ id, promisedAt: promisedAt.toISOString() })),
    items: lines.map(({ item, resolvedAt }) => ({ ...item, isResolved: resolvedAt !== null })),
  };
}

async function ordersCalledOff(db: Database, batchId: string): Promise<string[]> {
  const rows = await db.select({ id: orders.id }).from(orders).where(eq(orders.batchId, batchId));
  return rows.map(({ id }) => id);
}
