import { cellsWalked, type Cell, type Walk } from '@darkstore/contracts';
import { pickBatches, type Transaction } from '@darkstore/db';
import { planRest } from '@darkstore/routing';
import { eq, sql } from 'drizzle-orm';
import type { LockedOrder } from '../orders/transitions';
import { closeBatchWhenDone, lockBatch } from './batches';
import { loadTrips, type Trip } from './trips';

/**
 * Takes an order off the trip it is on. `change` must give it another status than PICKING.
 * The trip ends if that was its last order. Otherwise the way to what is left is planned
 * again from where the picker is.
 */
export async function leaveTrip(
  tx: Transaction,
  { id: orderId, batchId }: LockedOrder,
  change: () => Promise<LockedOrder>,
): Promise<LockedOrder> {
  // Two orders can leave the same trip at once. The second one then starts from the new plan.
  await lockBatch(tx, batchId!);
  const [trip] = await loadTrips(tx, eq(pickBatches.id, batchId!));
  const changed = await change();
  await closeBatchWhenDone(tx, batchId!, 'CANCELLED');
  await replan(tx, trip!, orderId);
  return changed;
}

/** The cell the picker is in, or the last one they went through completely. */
function whereabouts(walk: Walk): Cell {
  return walk.path[Math.floor(cellsWalked(walk, Date.now()))]!;
}

async function replan(tx: Transaction, trip: Trip, withoutOrderId: string): Promise<void> {
  const items = trip.items.filter((item) => item.orderId !== withoutOrderId);
  if (items.length === 0) return;
  const from = whereabouts(trip.walk);
  const done = items.filter((item) => item.resolvedAt);
  const open = items.filter((item) => !item.resolvedAt);
  const stops = planRest(
    trip.layout,
    from,
    open.map(({ id, shelfId, cell }) => ({ itemId: id, shelfId, cell })),
  );
  await tx
    .update(pickBatches)
    .set({
      route: [
        ...done.map(({ id, shelfId }) => ({ shelfId, itemIds: [id] })),
        ...stops.map(({ shelfId, itemIds }) => ({ shelfId, itemIds })),
      ],
      replannedAt: sql`now()`,
      replannedFrom: from,
    })
    .where(eq(pickBatches.id, trip.id));
}
