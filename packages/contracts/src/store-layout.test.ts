import { describe, expect, it } from 'vitest';
import { findCells, isWalkable, storeLayoutSchema } from './store-layout';

const layout = storeLayoutSchema.parse({ rows: ['####', '#S.#', '#.P#', '####'] });

describe('store layout', () => {
  it('lets people stand on floor and packing cells only', () => {
    expect(isWalkable(layout, { x: 2, y: 1 })).toBe(true);
    expect(isWalkable(layout, { x: 2, y: 2 })).toBe(true);
    expect(isWalkable(layout, { x: 1, y: 1 })).toBe(false);
    expect(isWalkable(layout, { x: 0, y: 0 })).toBe(false);
    expect(isWalkable(layout, { x: 99, y: -1 })).toBe(false);
  });

  it('finds cells by kind', () => {
    expect(findCells(layout, 'S')).toEqual([{ x: 1, y: 1 }]);
    expect(findCells(layout, 'P')).toEqual([{ x: 2, y: 2 }]);
  });

  it.each([
    ['uneven rows', ['###', '#P', '###']],
    ['unknown cells', ['###', '#X#', '#P#']],
    ['no packing station', ['###', '#.#', '###']],
  ])('rejects %s', (_label, rows) => {
    expect(storeLayoutSchema.safeParse({ rows }).success).toBe(false);
  });
});
