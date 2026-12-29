/** Measures the planner on random orders in the demo store. Run with `pnpm --filter @darkstore/routing compare`. */
import { openFloor, planTrip, type Visit } from '../src/index';
import { randomFrom, randomOrder, shortestPossible, store } from '../test/support';

const ROUNDS = 1_000;
const floor = openFloor(store.layout);
const average = (values: number[]) => values.reduce((total, value) => total + value, 0) / ROUNDS;
const metres = (value: number) => `${value.toFixed(0)} m`;
const less = (now: number, before: number) => `${((1 - now / before) * 100).toFixed(0)}%`;

function shortest(order: Visit[]): number {
  const shelves = new Map(order.map(({ shelfId, cell }) => [shelfId, cell]));
  const cells = [floor.start, ...shelves.values()];
  return shortestPossible(cells.map((a) => cells.map((b) => floor.distance(a, b))));
}

const random = randomFrom(2026);
console.log(`Average of ${ROUNDS} random orders each, on the demo store floor.\n`);
console.table(
  [2, 4, 6, 8, 10].map((lines) => {
    const orders = Array.from({ length: ROUNDS }, () => randomOrder(random, lines));
    const plans = orders.map((order) => planTrip(store.layout, [order]));
    const best = orders.map(shortest);
    const cart = average(plans.map((plan) => plan.cartOrderDistance));
    const planned = average(plans.map((plan) => plan.distance));
    const exact = plans.filter((plan, index) => plan.distance === best[index]).length;
    return {
      'products in order': lines,
      'cart order': metres(cart),
      'optimized route': metres(planned),
      shorter: less(planned, cart),
      'shortest possible': metres(average(best)),
      'already shortest': `${((exact / ROUNDS) * 100).toFixed(1)}%`,
    };
  }),
);
console.table(
  [2, 3].map((count) => {
    const plans = Array.from({ length: ROUNDS }, () =>
      planTrip(
        store.layout,
        Array.from({ length: count }, () => randomOrder(random, 3)),
      ),
    );
    const apart = average(plans.map((plan) => plan.unbatchedDistance));
    const together = average(plans.map((plan) => plan.distance));
    return {
      'orders of 3 products': count,
      'one trip each': metres(apart),
      'one trip together': metres(together),
      shorter: less(together, apart),
    };
  }),
);
