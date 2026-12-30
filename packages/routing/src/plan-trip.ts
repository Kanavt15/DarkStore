import type { Cell, StoreLayout } from '@darkstore/contracts';
import { openFloor, type Floor } from './floor';
import { bestTour, nearestNeighbour, tourLength, type Tour } from './tour';

/** One item to fetch, and where someone has to stand to reach its shelf. */
export interface Visit {
  itemId: string;
  shelfId: string;
  cell: Cell;
}

export interface Stop {
  shelfId: string;
  cell: Cell;
  itemIds: string[];
}

/** Distances are in metres, from the packing station and back. */
export interface TripPlan {
  /** Shelves in the order to visit them. */
  stops: Stop[];
  distance: number;
  /** The same shelves in the order the items were added to the cart. */
  cartOrderDistance: number;
  /** One optimized trip per order. */
  unbatchedDistance: number;
}

/** One stop per shelf, in the order the shelves first come up. */
function groupByShelf(visits: Visit[]): Stop[] {
  const stops = new Map<string, Stop>();
  for (const { itemId, shelfId, cell } of visits) {
    const stop = stops.get(shelfId);
    if (stop) stop.itemIds.push(itemId);
    else stops.set(shelfId, { shelfId, cell, itemIds: [itemId] });
  }
  return [...stops.values()];
}

/** `suggestion` is a further starting point to improve on: shelf IDs, repeats allowed. */
function planRoute(floor: Floor, visits: Visit[], suggestion?: string[]) {
  const stops = groupByShelf(visits);
  const cells = [floor.start, ...stops.map((stop) => stop.cell)];
  const distances = cells.map((from) => cells.map((to) => floor.distance(from, to)));

  const cartOrder: Tour = stops.map((_, index) => index + 1);
  const starts = [nearestNeighbour(distances), cartOrder];
  if (suggestion) {
    const numbers = new Map(stops.map((stop, index) => [stop.shelfId, index + 1]));
    starts.push([...new Set(suggestion)].map((shelfId) => numbers.get(shelfId)!));
  }
  const tour = bestTour(distances, starts);
  return {
    stops: tour.map((number) => stops[number - 1]!),
    distance: tourLength(distances, tour),
    cartOrderDistance: tourLength(distances, cartOrder),
  };
}

/**
 * Plans one trip for one or more orders, each given as its items in cart order.
 *
 * The result is a good route and not always the shortest one. It is never longer than
 * the two things it is compared with, though: both are among the starting points that
 * get improved.
 */
export function planTrip(layout: StoreLayout, orders: Visit[][]): TripPlan {
  const floor = openFloor(layout);
  const alone = orders.map((visits) => planRoute(floor, visits));
  const unbatchedDistance = alone.reduce((total, route) => total + route.distance, 0);
  const together =
    alone.length === 1
      ? alone[0]!
      : planRoute(
          floor,
          orders.flat(),
          alone.flatMap((route) => route.stops.map((stop) => stop.shelfId)),
        );
  return { ...together, unbatchedDistance };
}

/**
 * Plans the rest of a trip again, from wherever the picker is to the packing station. The
 * items come in the order planned so far. That order is a starting point here too, so the
 * result is never longer than going on as before.
 */
export function planRest(layout: StoreLayout, from: Cell, visits: Visit[]): Stop[] {
  const floor = openFloor(layout);
  const stops = groupByShelf(visits);
  const cells = [from, ...stops.map((stop) => stop.cell), floor.start];
  const distances = cells.map((a) => cells.map((b) => floor.distance(a, b)));
  const end = cells.length - 1;
  const asBefore: Tour = stops.map((_, index) => index + 1);
  const tour = bestTour(distances, [asBefore, nearestNeighbour(distances, end)], end);
  return tour.map((number) => stops[number - 1]!);
}
