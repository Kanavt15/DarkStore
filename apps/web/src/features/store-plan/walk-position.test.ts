import type { Walk } from '@darkstore/contracts';
import { describe, expect, it } from 'vitest';
import { isWalking, walkPosition } from './walk-position';

const start = Date.parse('2026-12-30T10:00:00.000Z');
const walk: Walk = {
  path: [
    { x: 0, y: 0 },
    { x: 1, y: 0 },
    { x: 1, y: 1 },
    { x: 1, y: 2 },
    { x: 1, y: 1 },
  ],
  nextStop: 3,
  since: '2026-12-30T10:00:00.000Z',
};
const afterCells = (cells: number) => start + (cells / 1.4) * 1000;

describe('simulated positions', () => {
  it('follow the path, also between cells', () => {
    expect(walkPosition(walk, start)).toEqual({ x: 0, y: 0 });
    expect(walkPosition(walk, afterCells(0.5)).x).toBeCloseTo(0.5);
    const later = walkPosition(walk, afterCells(1.25));
    expect(later.x).toBe(1);
    expect(later.y).toBeCloseTo(0.25);
  });

  it('wait at the next shelf until the item there is checked', () => {
    expect(walkPosition(walk, afterCells(100))).toEqual({ x: 1, y: 2 });
    expect(isWalking(walk, afterCells(2.9))).toBe(true);
    expect(isWalking(walk, afterCells(3.1))).toBe(false);
  });

  it('stay at the start for a screen whose clock is behind', () => {
    expect(walkPosition(walk, start - 60_000)).toEqual({ x: 0, y: 0 });
  });

  it('stand still when the next item is on the same shelf', () => {
    const still = { ...walk, nextStop: 0 };
    expect(isWalking(still, start)).toBe(false);
    expect(walkPosition(still, afterCells(5))).toEqual({ x: 0, y: 0 });
  });
});
