import type { Cell } from '@darkstore/contracts';
import { describe, expect, it } from 'vitest';
import { openFloor, planRest, planTrip, type Visit } from '../src/index';
import { randomFrom, randomOrder, shortestPossible, store } from './support';

const floor = openFloor(store.layout);
const visit = (code: string, itemId = code): Visit => ({
  itemId,
  shelfId: code,
  cell: store.shelves.find((shelf) => shelf.code === code)!.access,
});

function lengthFrom(from: Cell, stops: { cell: Cell }[]): number {
  let total = 0;
  let at = from;
  for (const cell of [...stops.map((stop) => stop.cell), floor.start]) {
    total += floor.distance(at, cell);
    at = cell;
  }
  return total;
}

describe('planning the rest of a trip', () => {
  it('drops a detour that only the order that left needed', () => {
    // The plan went to the far side of the store first, for an item that is not wanted now.
    const planned = [visit('A-05'), visit('A-01'), visit('A-10')];
    const from = visit('A-02').cell;
    const rest = planRest(store.layout, from, planned);
    expect(rest.map((stop) => stop.shelfId)).toEqual(['A-01', 'A-05', 'A-10']);
    expect(lengthFrom(from, rest)).toBeLessThan(lengthFrom(from, planned));
  });

  it('keeps items on the same shelf together, and has nothing to plan when none are left', () => {
    const from = visit('C-05').cell;
    const rest = planRest(store.layout, from, [visit('B-05', 'rice'), visit('B-05', 'dal')]);
    expect(rest).toMatchObject([{ shelfId: 'B-05', itemIds: ['rice', 'dal'] }]);
    expect(planRest(store.layout, from, [])).toEqual([]);
  });

  it('never loses an item, and is never longer than going on as before', () => {
    const random = randomFrom(11);
    let shorter = 0;
    for (let round = 0; round < 300; round++) {
      const orders = [
        randomOrder(random, 1 + random.below(8)),
        randomOrder(random, 1 + random.below(8)),
      ];
      const [staying, leaving] = orders as [Visit[], Visit[]];
      const planned = planTrip(store.layout, orders).stops;
      // Anywhere on the planned walk is a place the picker can be when an order leaves.
      const done = random.below(planned.length);
      const from = done === 0 ? floor.start : planned[done - 1]!.cell;
      const isLeft = new Set(staying.map((item) => item.itemId));
      const left = planned
        .slice(done)
        .flatMap(({ shelfId, cell, itemIds }) =>
          itemIds.map((itemId) => ({ itemId, shelfId, cell })),
        )
        .filter((item) => isLeft.has(item.itemId));

      const rest = planRest(store.layout, from, left);
      expect(rest.flatMap((stop) => stop.itemIds).sort()).toEqual(
        left.map((item) => item.itemId).sort(),
      );
      expect(leaving.some((item) => rest.some((stop) => stop.itemIds.includes(item.itemId)))).toBe(
        false,
      );
      const before = lengthFrom(from, left);
      expect(lengthFrom(from, rest)).toBeLessThanOrEqual(before);
      if (lengthFrom(from, rest) < before) shorter++;
    }
    // It has to be worth doing, too.
    expect(shorter).toBeGreaterThan(10);
  });

  it('stays close to the shortest way there is', () => {
    const random = randomFrom(12);
    let planned = 0;
    let shortest = 0;
    for (let round = 0; round < 60; round++) {
      const from = store.shelves[random.below(store.shelves.length)]!.access;
      const visits = randomOrder(random, 1 + random.below(10));
      const cells = [from, ...new Map(visits.map((item) => [item.shelfId, item.cell])).values()];
      const best = shortestPossible(
        cells.map((a) => cells.map((b) => floor.distance(a, b))),
        cells.map((cell) => floor.distance(cell, floor.start)),
      );
      const length = lengthFrom(from, planRest(store.layout, from, visits));
      expect(length).toBeGreaterThanOrEqual(best);
      planned += length;
      shortest += best;
    }
    expect(planned / shortest).toBeLessThan(1.1);
  });
});
