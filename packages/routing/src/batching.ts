/** What one picker can carry and keep apart: a few small bags. */
export const MAX_ORDERS_PER_TRIP = 3;
export const SMALL_ORDER_UNITS = 6;
export const MAX_SHARED_TRIP_UNITS = 12;

/** Whether orders of these sizes can be picked together. An order alone always can. */
export function fitsOneTrip(unitCounts: number[]): boolean {
  if (unitCounts.length <= 1) return true;
  return (
    unitCounts.length <= MAX_ORDERS_PER_TRIP &&
    unitCounts.every((units) => units <= SMALL_ORDER_UNITS) &&
    unitCounts.reduce((total, units) => total + units, 0) <= MAX_SHARED_TRIP_UNITS
  );
}

/**
 * The next trip to make, from waiting orders sorted oldest first. It always starts with
 * the oldest order, so batching never makes anyone wait for a better match.
 */
export function suggestTrip<Order extends { unitCount: number }>(waiting: Order[]): Order[] {
  const trip: Order[] = [];
  for (const order of waiting) {
    const units = [...trip, order].map(({ unitCount }) => unitCount);
    if (fitsOneTrip(units)) trip.push(order);
  }
  return trip;
}
