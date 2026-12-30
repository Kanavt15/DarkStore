import type { PickerWork } from '@darkstore/contracts';
import { orderItems, orders, pickBatches, stores, type Database } from '@darkstore/db';
import { suggestTrip } from '@darkstore/routing';
import { and, asc, count, desc, eq, sql } from 'drizzle-orm';
import { HttpError } from '../../platform/errors';
import { listPutBacks } from './put-backs';
import { loadTrips, type Trip, type TripOrder } from './trips';

const QUEUE_LIMIT = 50;

export interface Picker {
  id: string;
  storeId: string;
}

/** What one picker sees: their trip, if they are on one, and the orders waiting. */
export async function describeWork(db: Database, picker: Picker): Promise<PickerWork> {
  const latestTrip = db
    .select({ id: pickBatches.id })
    .from(pickBatches)
    .where(eq(pickBatches.pickerId, picker.id))
    .orderBy(desc(pickBatches.createdAt))
    .limit(1);
  const [[store], [trip], rows, putBacks] = await Promise.all([
    db
      .select({ id: stores.id, name: stores.name })
      .from(stores)
      .where(eq(stores.id, picker.storeId)),
    loadTrips(db, eq(pickBatches.id, latestTrip)),
    db
      .select({
        id: orders.id,
        promisedAt: orders.promisedAt,
        lineCount: count(),
        unitCount: sql<number>`sum(${orderItems.qty})`.mapWith(Number),
        baggedCount: sql<number>`sum(${orderItems.pickedQty})`.mapWith(Number),
      })
      .from(orders)
      .innerJoin(orderItems, eq(orderItems.orderId, orders.id))
      .where(and(eq(orders.storeId, picker.storeId), eq(orders.status, 'PAID')))
      .groupBy(orders.id)
      .orderBy(asc(orders.paidAt), asc(orders.id))
      .limit(QUEUE_LIMIT),
    listPutBacks(db, picker.storeId),
  ]);
  if (!store) throw new HttpError(404, 'STORE_NOT_FOUND', 'Your store no longer exists');

  const bagOf = (orderId: string) => trip?.orders.find(({ id }) => id === orderId)?.bag ?? null;
  const waiting = rows.map((order) => ({ ...order, promisedAt: order.promisedAt!.toISOString() }));
  return {
    store,
    // With no order left to pick, the trip is over.
    pick: trip && trip.items.length > 0 ? describeTrip(trip) : null,
    calledOff: (trip?.orders ?? []).filter(isCalledOff).map(({ id, bag }) => ({ id, bag })),
    putBacks: putBacks.map((putBack) => ({ ...putBack, bag: bagOf(putBack.orderId) })),
    waiting,
    suggested: suggestTrip(waiting).map((order) => order.id),
  };
}

function describeTrip(trip: Trip): NonNullable<PickerWork['pick']> {
  return {
    id: trip.id,
    orders: trip.orders
      .filter((order) => order.status === 'PICKING')
      .map(({ id, bag, promisedAt, items }) => ({
        id,
        bag,
        promisedAt: promisedAt.toISOString(),
        baggedCount: items
          .filter(({ resolvedAt }) => resolvedAt && resolvedAt < trip.startedAt)
          .reduce((total, item) => total + item.pickedQty, 0),
      })),
    bagCount: trip.bagCount,
    items: trip.items.map(({ resolvedAt, cell: _cell, shelfId: _shelfId, ...item }) => ({
      ...item,
      isResolved: resolvedAt !== null,
    })),
    walk: trip.walk,
    isReplanned: trip.isReplanned,
    distance: trip.distance,
    cartOrderDistance: trip.cartOrderDistance,
  };
}

/**
 * If there is something in its bag it is listed among the items to put back instead. An
 * order also ends as cancelled when its picker found none of it, which is no news to them.
 */
function isCalledOff({ status, items }: TripOrder): boolean {
  if (status !== 'CANCELLED' && status !== 'REFUNDED') return false;
  return (
    items.some((item) => item.resolvedAt === null) && items.every((item) => item.pickedQty === 0)
  );
}
