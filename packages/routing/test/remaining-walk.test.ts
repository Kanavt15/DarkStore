import { storeLayoutSchema } from '@darkstore/contracts';
import { describe, expect, it } from 'vitest';
import { remainingWalk } from '../src/index';

/** One aisle, with the packing station at its left end. */
const layout = storeLayoutSchema.parse({ rows: ['######', 'P.....', '######'] });
const at = (x: number) => ({ x, y: 1 });
const columns = (walk: { path: { x: number }[] }) => walk.path.map((cell) => cell.x);

describe('the walk that is left', () => {
  it('passes every stop in turn and ends at the packing station', () => {
    const walk = remainingWalk(layout, { from: at(1), stops: [at(3), at(2)] });
    expect(columns(walk)).toEqual([1, 2, 3, 2, 1, 0]);
    expect(walk.nextStop).toBe(2);
  });

  it('begins at the packing station before anything is picked', () => {
    const walk = remainingWalk(layout, { stops: [at(2)] });
    expect(columns(walk)).toEqual([0, 1, 2, 1, 0]);
    expect(walk.nextStop).toBe(2);
  });

  it('stays put when the next item is on the same shelf', () => {
    const walk = remainingWalk(layout, { from: at(2), stops: [at(2), at(3)] });
    expect(walk.nextStop).toBe(0);
    expect(columns(walk)).toEqual([2, 3, 2, 1, 0]);
  });

  it('only leads back once nothing is left to fetch', () => {
    const walk = remainingWalk(layout, { from: at(2), stops: [] });
    expect(columns(walk)).toEqual([2, 1, 0]);
    expect(walk.nextStop).toBe(2);
  });
});
