import { describe, expect, it } from 'vitest';
import { openFloor, planTrip, type TripPlan, type Visit } from '../src/index';
import { randomFrom, randomOrder, shortestPossible, store } from './support';

const floor = openFloor(store.layout);
const visit = (code: string, itemId = code): Visit => ({
  itemId,
  shelfId: code,
  cell: store.shelves.find((shelf) => shelf.code === code)!.access,
});
const codes = (plan: TripPlan) => plan.stops.map((stop) => stop.shelfId);

function shortestTrip(orders: Visit[][]): number {
  const shelves = new Map(orders.flat().map(({ shelfId, cell }) => [shelfId, cell]));
  const cells = [floor.start, ...shelves.values()];
  return shortestPossible(cells.map((a) => cells.map((b) => floor.distance(a, b))));
}

describe('planning a trip', () => {
  it('visits a shelf once, with all its items, on the way out or back', () => {
    const plan = planTrip(store.layout, [
      [visit('A-01', 'rice'), visit('A-10', 'salt'), visit('A-05'), visit('A-01', 'dal')],
    ]);
    // One aisle: every order of its shelves is at least the walk to the far end and back.
    const farEnd = floor.distance(floor.start, visit('A-01').cell);
    expect(plan.distance).toBe(2 * farEnd);
    expect(plan.cartOrderDistance).toBeGreaterThan(plan.distance);
    expect(codes(plan).sort()).toEqual(['A-01', 'A-05', 'A-10']);
    expect(plan.stops.find((stop) => stop.shelfId === 'A-01')!.itemIds).toEqual(['rice', 'dal']);
  });

  it('beats a cart order that runs back and forth across the store', () => {
    const plan = planTrip(store.layout, [
      [visit('I-01'), visit('A-10'), visit('J-10'), visit('A-09'), visit('I-02')],
    ]);
    expect(plan.distance).toBeLessThan(plan.cartOrderDistance / 2);
    expect(plan.unbatchedDistance).toBe(plan.distance);
  });

  it('measures a single stop as the way there and back', () => {
    const plan = planTrip(store.layout, [[visit('J-01')]]);
    const there = floor.distance(floor.start, visit('J-01').cell);
    expect(plan).toMatchObject({
      distance: 2 * there,
      cartOrderDistance: 2 * there,
      unbatchedDistance: 2 * there,
    });
  });

  it('gives the same answer every time', () => {
    const orders = [randomOrder(randomFrom(4), 6), randomOrder(randomFrom(5), 5)];
    expect(planTrip(store.layout, orders)).toEqual(planTrip(store.layout, orders));
  });

  it('never loses an item, and never loses to cart order or to separate trips', () => {
    const random = randomFrom(6);
    for (let round = 0; round < 400; round++) {
      const orders = Array.from({ length: 1 + random.below(3) }, () =>
        randomOrder(random, 1 + random.below(12)),
      );
      const plan = planTrip(store.layout, orders);
      expect(plan.stops.flatMap((stop) => stop.itemIds).sort()).toEqual(
        orders
          .flat()
          .map((item) => item.itemId)
          .sort(),
      );
      expect(new Set(codes(plan)).size).toBe(plan.stops.length);
      expect(plan.distance).toBeLessThanOrEqual(plan.cartOrderDistance);
      expect(plan.distance).toBeLessThanOrEqual(plan.unbatchedDistance);

      // The distance it reports is what someone following the stops would walk.
      const cells = [floor.start, ...plan.stops.map((stop) => stop.cell), floor.start];
      const walked = cells
        .slice(1)
        .map((cell, index) => floor.walk(cells[index]!, cell).length - 1);
      expect(walked.reduce((total, metres) => total + metres, 0)).toBe(plan.distance);
    }
  });

  // Two real cases in which improving only the other starting points ends up longer.
  it('keeps to the cart order where that is hard to beat', () => {
    const plan = planTrip(store.layout, [
      ['B-06', 'D-06', 'J-05', 'H-09'].map((code) => visit(code)),
    ]);
    expect(plan.distance).toBeLessThanOrEqual(plan.cartOrderDistance);
  });

  it('keeps to one order after the other where that is hard to beat', () => {
    const plan = planTrip(store.layout, [
      [visit('A-10')],
      ['E-09', 'C-07', 'J-01', 'F-10', 'F-04'].map((code) => visit(code)),
    ]);
    expect(plan.distance).toBeLessThanOrEqual(plan.unbatchedDistance);
  });

  it('stays close to the shortest trip there is', () => {
    const random = randomFrom(7);
    const gaps = Array.from({ length: 300 }, () => {
      const order = randomOrder(random, 1 + random.below(9));
      const shortest = shortestTrip([order]);
      const { distance } = planTrip(store.layout, [order]);
      expect(distance).toBeGreaterThanOrEqual(shortest);
      return distance / shortest - 1;
    });
    const average = gaps.reduce((total, gap) => total + gap, 0) / gaps.length;
    expect(average).toBeLessThan(0.01);
    expect(Math.max(...gaps)).toBeLessThan(0.2);
  });
});
