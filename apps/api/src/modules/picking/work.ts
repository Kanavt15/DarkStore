import type { PickerWork } from '@darkstore/contracts';
import { orderItems, orders, pickBatches, stores, type Database } from '@darkstore/db';
import { suggestTrip } from '@darkstore/routing';
import { and, asc, count, desc, eq, sql } from 'drizzle-orm';
import { HttpError } from '../../platform/errors';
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
  const [[store], [trip], rows] = await Promise.all([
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
      })
      .from(orders)
      .innerJoin(orderItems, eq(orderItems.orderId, orders.id))
      .where(and(eq(orders.storeId, picker.storeId), eq(orders.status, 'PAID')))
      .groupBy(orders.id)
      .orderBy(asc(orders.paidAt), asc(orders.id))
      .limit(QUEUE_LIMIT),
  ]);
  if (!store) throw new HttpError(404, 'STORE_NOT_FOUND', 'Your store no longer exists');

  const waiting = rows.map((order) => ({ ...order, promisedAt: order.promisedAt!.toISOString() }));
  return {
    store,
    // With no order left to pick, the trip is over.
    pick: trip && trip.items.length > 0 ? describeTrip(trip) : null,
    calledOff: (trip?.orders ?? []).filter(isCalledOff).map(({ id, bag }) => ({ id, bag })),
    waiting,
    suggested: suggestTrip(waiting).map((order) => order.id),
  };
}

function describeTrip(trip: Trip): NonNullable<PickerWork['pick']> {
  return {
    id: trip.id,
    orders: trip.orders
      .filter((order) => order.status === 'PICKING')
      .map(({ id, bag, promisedAt }) => ({ id, bag, promisedAt: promisedAt.toISOString() })),
    bagCount: trip.orders.length,
    items: trip.items.map(({ resolvedAt, cell: _cell, ...item }) => ({
      ...item,
      isResolved: resolvedAt !== null,
    })),
    walk: trip.walk,
    distance: trip.distance,
    cartOrderDistance: trip.cartOrderDistance,
  };
}

/** An order also ends as cancelled when none of it was found, and then nothing goes back. */
function isCalledOff({ status, items }: TripOrder): boolean {
  if (status !== 'CANCELLED' && status !== 'REFUNDED') return false;
  return items.some((item) => item.resolvedAt === null || item.pickedQty > 0);
}
