import {
  BOARD_STATUSES,
  type BoardOrder,
  type BoardStatus,
  type ManagerOverview,
} from '@darkstore/contracts';
import { orderItems, orders, pickBatches, stores, users, type Database } from '@darkstore/db';
import { and, asc, count, eq, gt, inArray, isNotNull, sql } from 'drizzle-orm';
import type { PgColumn } from 'drizzle-orm/pg-core';
import { HttpError } from '../../platform/errors';
import { loadTrips, type Trip } from '../picking/trips';
import { currentRushHour } from '../rush-hour/rush-hour';
import { listLowStock } from './stock';

export const BOARD_LIMIT = 200;

export async function requireStore(db: Database, storeId: string) {
  const [store] = await db
    .select({ id: stores.id, name: stores.name })
    .from(stores)
    .where(eq(stores.id, storeId));
  if (!store) throw new HttpError(404, 'STORE_NOT_FOUND', 'Your store no longer exists');
  return store;
}

/** Paid orders that have not arrived yet, the ones due first at the top. */
async function listBoard(db: Database, storeId: string): Promise<BoardOrder[]> {
  const rows = await db
    .select({
      id: orders.id,
      status: orders.status,
      promisedAt: orders.promisedAt,
      unitCount: sql<number>`sum(${orderItems.qty})`.mapWith(Number),
      lineCount: count(),
      checkedCount: count(orderItems.resolvedAt),
      pickerName: users.name,
      isSimulated: orders.isSimulated,
    })
    .from(orders)
    .innerJoin(orderItems, eq(orderItems.orderId, orders.id))
    .leftJoin(pickBatches, eq(pickBatches.id, orders.batchId))
    .leftJoin(users, eq(users.id, pickBatches.pickerId))
    .where(and(eq(orders.storeId, storeId), inArray(orders.status, BOARD_STATUSES)))
    .groupBy(orders.id, users.name)
    .orderBy(asc(orders.promisedAt), asc(orders.id))
    .limit(BOARD_LIMIT);
  return rows.map((row) => ({
    ...row,
    status: row.status as BoardStatus,
    promisedAt: row.promisedAt!.toISOString(),
  }));
}

async function countBoard(db: Database, storeId: string): Promise<Record<BoardStatus, number>> {
  const rows = await db
    .select({ status: orders.status, total: count() })
    .from(orders)
    .where(and(eq(orders.storeId, storeId), inArray(orders.status, BOARD_STATUSES)))
    .groupBy(orders.status);
  const totals = new Map(rows.map(({ status, total }) => [status, total]));
  return Object.fromEntries(
    BOARD_STATUSES.map((status) => [status, totals.get(status) ?? 0]),
  ) as Record<BoardStatus, number>;
}

/** How far finished trips led, against the two ways they could have been walked instead. */
async function measureWalking(db: Database, storeId: string): Promise<ManagerOverview['walking']> {
  const metres = (column: PgColumn) => sql<number>`coalesce(sum(${column}), 0)`.mapWith(Number);
  const [row] = await db
    .select({
      tripCount: count(),
      distance: metres(pickBatches.distance),
      cartOrderDistance: metres(pickBatches.cartOrderDistance),
      unbatchedDistance: metres(pickBatches.unbatchedDistance),
    })
    .from(pickBatches)
    .where(
      and(
        eq(pickBatches.storeId, storeId),
        eq(pickBatches.status, 'COMPLETED'),
        gt(pickBatches.completedAt, sql`now() - interval '24 hours'`),
        isNotNull(pickBatches.distance),
      ),
    );
  return row!;
}

const describeTrip = ({ id, pickerName, orders, items, walk }: Trip) => ({
  id,
  pickerName,
  orderIds: orders.filter((order) => order.status === 'PICKING').map((order) => order.id),
  lineCount: items.length,
  checkedCount: items.filter((item) => item.resolvedAt).length,
  nextShelf: items.find((item) => !item.resolvedAt)?.shelfCode ?? null,
  walk,
});

/** Everything on the manager's main screen, in one answer. */
export async function describeStore(db: Database, storeId: string): Promise<ManagerOverview> {
  const active = and(eq(pickBatches.storeId, storeId), eq(pickBatches.status, 'ACTIVE'));
  const [store, board, orderCounts, trips, rushHour, lowStock, walking] = await Promise.all([
    requireStore(db, storeId),
    listBoard(db, storeId),
    countBoard(db, storeId),
    loadTrips(db, active),
    currentRushHour(db, storeId),
    listLowStock(db, storeId),
    measureWalking(db, storeId),
  ]);
  return {
    store,
    orders: board,
    orderCounts,
    // The last order can be packed between two of the queries.
    trips: trips.filter((trip) => trip.items.length > 0).map(describeTrip),
    rushHour,
    lowStock,
    walking,
  };
}
