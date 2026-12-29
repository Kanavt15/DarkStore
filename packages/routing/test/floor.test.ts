import { isWalkable, storeLayoutSchema, type Cell, type StoreLayout } from '@darkstore/contracts';
import { describe, expect, it } from 'vitest';
import { openFloor } from '../src/index';
import { isNextTo, randomFrom, store } from './support';

const shelf = (code: string) => store.shelves.find((candidate) => candidate.code === code)!.access;

/** Checked against a different and much slower method: keep relaxing until nothing changes. */
function slowDistances(layout: StoreLayout, target: Cell): Map<string, number> {
  const cells = layout.rows.flatMap((row, y) => [...row].map((_, x) => ({ x, y })));
  const floor = cells.filter((cell) => isWalkable(layout, cell));
  const known = new Map([[`${target.x},${target.y}`, 0]]);
  for (let isChanged = true; isChanged;) {
    isChanged = false;
    for (const cell of floor) {
      const near = floor.filter((other) => isNextTo(cell, other));
      const best = Math.min(...near.map(({ x, y }) => (known.get(`${x},${y}`) ?? Infinity) + 1));
      const key = `${cell.x},${cell.y}`;
      if (best < (known.get(key) ?? Infinity)) {
        known.set(key, best);
        isChanged = true;
      }
    }
  }
  return known;
}

describe('distances', () => {
  it('match a second method on random floors, including places nobody can reach', () => {
    const random = randomFrom(1);
    let walled = 0;
    for (let round = 0; round < 60; round++) {
      const [width, height] = [4 + random.below(6), 4 + random.below(6)];
      const rows = Array.from({ length: height }, () =>
        Array.from({ length: width }, () => '..#S'[random.below(4)]!),
      );
      rows[random.below(height)]![random.below(width)] = 'P';
      const layout = storeLayoutSchema.parse({ rows: rows.map((row) => row.join('')) });
      const floor = openFloor(layout);
      const expected = slowDistances(layout, floor.start);

      for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {
          const known = expected.get(`${x},${y}`);
          const ask = () => floor.distance({ x, y }, floor.start);
          if (known === undefined) {
            expect(ask).toThrow('There is no way');
            walled++;
          } else {
            expect(ask()).toBe(known);
            expect(floor.distance(floor.start, { x, y })).toBe(known);
          }
        }
      }
    }
    expect(walled).toBeGreaterThan(0);
  });

  it('go around racks and through the only door of the cold room', () => {
    const floor = openFloor(store.layout);
    // The two sides of one rack, a metre of shelving apart, are a walk around its end.
    expect(floor.distance(shelf('A-05'), shelf('B-05'))).toBe(5);
    expect(floor.distance(shelf('A-01'), shelf('B-01'))).toBe(5);
    // Both stand at the wall of the cold room, on either side of it.
    const [outside, inside] = [
      { x: 19, y: 1 },
      { x: 21, y: 1 },
    ];
    expect(floor.distance(outside, inside)).toBe(6 + 2 + 6);
    expect(floor.walk(outside, inside)).toContainEqual({ x: 20, y: 7 });
  });
});

describe('walks', () => {
  it('step from cell to cell on open floor and are as long as the distance', () => {
    const floor = openFloor(store.layout);
    for (const { access } of store.shelves) {
      const cells = floor.walk(floor.start, access);
      expect(cells[0]).toEqual(floor.start);
      expect(cells.at(-1)).toEqual(access);
      expect(cells).toHaveLength(floor.distance(floor.start, access) + 1);
      expect(cells.every((cell) => isWalkable(store.layout, cell))).toBe(true);
      expect(cells.slice(1).every((cell, index) => isNextTo(cell, cells[index]!))).toBe(true);
    }
  });

  it('do not turn more than they have to', () => {
    // The shelf forces the first step down, and from there one turn is enough.
    const layout = storeLayoutSchema.parse({ rows: ['PS...', '.....', '.....'] });
    const cells = openFloor(layout).walk({ x: 0, y: 0 }, { x: 4, y: 2 });
    const turns = cells.filter((_, index) => {
      const [before, after] = [cells[index - 1], cells[index + 1]];
      return before && after && before.x !== after.x && before.y !== after.y;
    });
    expect(cells).toHaveLength(7);
    expect(turns).toHaveLength(1);
  });

  it('of no distance stay where they are', () => {
    const { start, walk } = openFloor(store.layout);
    expect(walk(start, start)).toEqual([start]);
  });
});
