import { describe, expect, it } from 'vitest';
import { fitsOneTrip, suggestTrip } from '../src/index';

const waiting = (...units: number[]) =>
  units.map((unitCount, index) => ({ id: index + 1, unitCount }));
const suggested = (...units: number[]) => suggestTrip(waiting(...units)).map((order) => order.id);

describe('batching', () => {
  it.each([
    ['one order of any size', [40], true],
    ['three small orders', [4, 4, 4], true],
    ['four orders', [1, 1, 1, 1], false],
    ['a large order with a small one', [7, 1], false],
    ['small orders that are too much together', [6, 6, 1], false],
  ])('%s: %j fits is %s', (_label, units, fits) => {
    expect(fitsOneTrip(units)).toBe(fits);
  });

  it('starts with the oldest order and fills up with small ones, oldest first', () => {
    expect(suggested(3, 2, 4, 1)).toEqual([1, 2, 3]);
    expect(suggested(6, 9, 5, 2, 1)).toEqual([1, 3, 5]);
    expect(suggested(2)).toEqual([1]);
    expect(suggested()).toEqual([]);
  });

  it('sends a large order out alone instead of making it wait', () => {
    expect(suggested(8, 1, 1)).toEqual([1]);
  });
});
