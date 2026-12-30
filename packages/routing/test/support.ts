import type { Cell } from '@darkstore/contracts';
import { planShelves, storeLayout } from '@darkstore/db/seed/layout';
import type { Distances } from '../src/tour';
import type { Visit } from '../src/index';

/** Repeatable random numbers (mulberry32), so a failing case can be run again. */
export function randomFrom(seed: number) {
  let state = seed;
  const next = () => {
    state = (state + 0x6d2b79f5) | 0;
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state);
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 2 ** 32;
  };
  return {
    next,
    below: (limit: number) => Math.floor(next() * limit),
  };
}
export type Random = ReturnType<typeof randomFrom>;

export const store = { layout: storeLayout, shelves: planShelves() };

/** An order for items on random shelves of the demo store, in the order they came to mind. */
export function randomOrder(random: Random, lineCount: number): Visit[] {
  return Array.from({ length: lineCount }, (_, line) => {
    const shelf = store.shelves[random.below(store.shelves.length)]!;
    return {
      itemId: `${shelf.code} ${line} ${random.next()}`,
      shelfId: shelf.code,
      cell: shelf.access,
    };
  });
}

/**
 * The true shortest way past every stop and on to `goal`, by trying every combination with
 * dynamic programming (Held-Karp). `goal` holds the distance from each stop to where the
 * tour ends, which is back at stop 0 unless given. Only practical for about a dozen stops.
 */
export function shortestPossible(distances: Distances, goal = distances[0]!): number {
  const stops = distances.length - 1;
  if (stops === 0) return goal[0]!;
  const all = 1 << stops;
  // best[visited][last]: the shortest way to visit exactly those stops, ending at `last`.
  const best = Array.from({ length: all }, () => new Array<number>(stops).fill(Infinity));
  for (let stop = 0; stop < stops; stop++) best[1 << stop]![stop] = distances[0]![stop + 1]!;
  for (let visited = 1; visited < all; visited++) {
    for (let last = 0; last < stops; last++) {
      const length = best[visited]![last]!;
      if (length === Infinity) continue;
      for (let next = 0; next < stops; next++) {
        if (visited & (1 << next)) continue;
        const row = best[visited | (1 << next)]!;
        row[next] = Math.min(row[next]!, length + distances[last + 1]![next + 1]!);
      }
    }
  }
  return Math.min(...best[all - 1]!.map((length, last) => length + goal[last + 1]!));
}

export const isNextTo = (a: Cell, b: Cell) => Math.abs(a.x - b.x) + Math.abs(a.y - b.y) === 1;
