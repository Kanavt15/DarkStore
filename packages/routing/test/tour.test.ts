import { describe, expect, it } from 'vitest';
import { bestTour, nearestNeighbour, tourLength, twoOpt, type Distances } from '../src/tour';
import { randomFrom, shortestPossible, type Random } from './support';

const byNumber = (a: number, b: number) => a - b;
const numbersUpTo = (count: number) => Array.from({ length: count }, (_, index) => index + 1);

function shuffle(random: Random, values: number[]): number[] {
  const left = [...values];
  return values.map(() => left.splice(random.below(left.length), 1)[0]!);
}

/** Random points on a grid, with walking distances between them. */
function randomDistances(random: Random, stops: number): Distances {
  const points = Array.from({ length: stops + 1 }, () => [random.below(20), random.below(20)]);
  return points.map((a) => points.map((b) => Math.abs(a[0]! - b[0]!) + Math.abs(a[1]! - b[1]!)));
}

describe('tours', () => {
  it('measure the way there, between stops, and back', () => {
    const distances = [
      [0, 1, 2],
      [1, 0, 5],
      [2, 5, 0],
    ];
    expect(tourLength(distances, [1, 2])).toBe(1 + 5 + 2);
    expect(tourLength(distances, [2])).toBe(4);
    expect(tourLength(distances, [])).toBe(0);
  });

  it('by nearest neighbour go to the closest stop left each time', () => {
    // On a line: the start at 0, and stops at 3, -1, 4 and -10.
    const places = [0, 3, -1, 4, -10];
    const distances = places.map((a) => places.map((b) => Math.abs(a - b)));
    expect(nearestNeighbour(distances)).toEqual([2, 1, 3, 4]);
  });

  it('are untangled by 2-opt', () => {
    // The corners of a square, visited so that the path crosses itself.
    const corners = [
      [0, 0],
      [0, 5],
      [5, 5],
      [5, 0],
    ];
    const distances = corners.map((a) =>
      corners.map((b) => Math.abs(a[0]! - b[0]!) + Math.abs(a[1]! - b[1]!)),
    );
    expect(tourLength(distances, [2, 1, 3])).toBe(30);
    expect(tourLength(distances, twoOpt(distances, [2, 1, 3]))).toBe(20);
  });

  it('keep every stop exactly once and never get longer', () => {
    const random = randomFrom(2);
    for (let round = 0; round < 300; round++) {
      const stops = random.below(30);
      const distances = randomDistances(random, stops);
      const given = shuffle(random, numbersUpTo(stops));
      const nearest = nearestNeighbour(distances);
      const best = bestTour(distances, [nearest, given]);
      for (const tour of [nearest, twoOpt(distances, given), best]) {
        expect([...tour].sort(byNumber)).toEqual(numbersUpTo(stops));
      }
      const length = tourLength(distances, best);
      expect(length).toBeLessThanOrEqual(tourLength(distances, given));
      expect(length).toBeLessThanOrEqual(tourLength(distances, nearest));
    }
  });

  it('can end somewhere other than where they started', () => {
    // On a line: the start at 5, the end at 0, and stops on both sides.
    const places = [5, 3, 8, 1, 0];
    const distances = places.map((a) => places.map((b) => Math.abs(a - b)));
    const end = 4;
    expect(nearestNeighbour(distances, end)).toEqual([1, 3, 2]);
    expect(tourLength(distances, [1, 3, 2], end)).toBe(2 + 2 + 7 + 8);
    // Out to the far side first, then home past the others.
    expect(bestTour(distances, [[1, 3, 2]], end)).toEqual([2, 1, 3]);
    expect(tourLength(distances, [], end)).toBe(5);
  });
});

describe('the exact solver used for comparison', () => {
  it('agrees with trying every order', () => {
    const random = randomFrom(3);
    const everyOrder = (stops: number[]): number[][] =>
      stops.length === 0
        ? [[]]
        : stops.flatMap((stop) =>
            everyOrder(stops.filter((other) => other !== stop)).map((rest) => [stop, ...rest]),
          );
    for (let round = 0; round < 40; round++) {
      const stops = random.below(7);
      const distances = randomDistances(random, stops);
      const lengths = everyOrder(numbersUpTo(stops)).map((tour) => tourLength(distances, tour));
      expect(shortestPossible(distances)).toBe(Math.min(...lengths));
    }
  });
});
