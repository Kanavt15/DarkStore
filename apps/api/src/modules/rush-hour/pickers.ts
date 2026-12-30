import { WALKING_CELLS_PER_SECOND, type Walk } from '@darkstore/contracts';
import { orderItems, orders, pickBatches, putBacks, users, type Database } from '@darkstore/db';
import { suggestTrip } from '@darkstore/routing';
import { and, asc, eq, inArray, isNull, sql } from 'drizzle-orm';
import { HttpError } from '../../platform/errors';
import { packOrder, resolveItem, startTrip } from '../picking/pick-order';
import { finishPutBack } from '../picking/put-backs';
import { loadTrips, type Trip } from '../picking/trips';
import type { Picker } from '../picking/work';
import { byAge } from './people';
import type { RushHourDeps } from './shoppers';

/** Taking an item off the shelf and scanning it. */
const HANDLING_MS = 2_000;
/** How often a shelf turns out to hold less than the books say. */
const MISSING_CHANCE = 0.04;

/** When someone who walks at the simulated pace is done at their next stop. */
export const readyAt = ({ since, nextStop }: Walk): number =>
  Date.parse(since) + (nextStop / WALKING_CELLS_PER_SECOND) * 1000 + HANDLING_MS;

/**
 * Lets each simulated picker do the next thing they would have got round to by now. Where
 * they are follows from what they last checked, so nothing is lost if the worker restarts.
 * They only take simulated orders: a real customer's order is left to a real picker.
 */
export async function movePickers(deps: RushHourDeps, now: number): Promise<number> {
  const { db } = deps;
  const pickers = await db
    .select({ id: users.id, storeId: users.storeId, tripId: pickBatches.id })
    .from(users)
    .leftJoin(
      pickBatches,
      and(eq(pickBatches.pickerId, users.id), eq(pickBatches.status, 'ACTIVE')),
    )
    .where(and(eq(users.isSimulated, true), eq(users.role, 'PICKER')))
    .orderBy(...byAge);
  if (pickers.length === 0) return 0;

  const tripIds = pickers.flatMap(({ tripId }) => tripId ?? []);
  const trips = tripIds.length > 0 ? await loadTrips(db, inArray(pickBatches.id, tripIds)) : [];
  let steps = 0;
  for (const { id, storeId, tripId } of pickers) {
    const picker: Picker = { id, storeId: storeId! };
    const trip = trips.find((candidate) => candidate.id === tripId);
    try {
      const hasActed = trip
        ? await continueTrip(deps, picker, trip, now)
        : (await putBack(db, picker)) || (await setOff(db, picker));
      if (hasActed) steps++;
    } catch (error) {
      // Somebody else was faster, or a manager cancelled the order. They look again next time.
      if (!(error instanceof HttpError)) throw error;
    }
  }
  return steps;
}

async function continueTrip(
  { db, random = Math.random }: RushHourDeps,
  picker: Picker,
  trip: Trip,
  now: number,
): Promise<boolean> {
  if (now < readyAt(trip.walk)) return false;
  const next = trip.items.find((item) => !item.resolvedAt);
  if (next) {
    const missingQty = random() < MISSING_CHANCE ? 1 : 0;
    await resolveItem(db, picker, next.id, { pickedQty: next.qty - missingQty, missingQty });
    return true;
  }
  for (const { id, status } of trip.orders) {
    if (status === 'PICKING') await packOrder(db, picker, id);
  }
  return true;
}

/** Empties the bag of a simulated order that was cancelled, if there is one. */
async function putBack(db: Database, { id, storeId }: Picker): Promise<boolean> {
  const [open] = await db
    .select({ orderId: putBacks.orderId })
    .from(putBacks)
    .innerJoin(orders, eq(orders.id, putBacks.orderId))
    .where(
      and(eq(putBacks.storeId, storeId), isNull(putBacks.doneAt), eq(orders.isSimulated, true)),
    )
    .orderBy(asc(putBacks.createdAt))
    .limit(1);
  if (!open) return false;
  await finishPutBack(db, { id, storeId }, open.orderId);
  return true;
}

async function setOff(db: Database, picker: Picker): Promise<boolean> {
  const waiting = await db
    .select({ id: orders.id, unitCount: sql<number>`sum(${orderItems.qty})`.mapWith(Number) })
    .from(orders)
    .innerJoin(orderItems, eq(orderItems.orderId, orders.id))
    .where(
      and(
        eq(orders.storeId, picker.storeId),
        eq(orders.status, 'PAID'),
        eq(orders.isSimulated, true),
      ),
    )
    .groupBy(orders.id)
    .orderBy(asc(orders.paidAt), asc(orders.id))
    .limit(10);
  const trip = suggestTrip(waiting);
  if (trip.length === 0) return false;
  await startTrip(
    db,
    picker,
    trip.map((order) => order.id),
  );
  return true;
}
