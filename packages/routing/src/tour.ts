/**
 * Round trips over numbered stops. Stop 0 is where the trip starts and ends, and is
 * left out of tours. `distances[a][b]` must equal `distances[b][a]`.
 */
export type Distances = readonly (readonly number[])[];
export type Tour = readonly number[];

const between = (distances: Distances, a: number, b: number) => distances[a]![b]!;

export function tourLength(distances: Distances, tour: Tour): number {
  let total = 0;
  let at = 0;
  for (const stop of tour) {
    total += between(distances, at, stop);
    at = stop;
  }
  return total + between(distances, at, 0);
}

/** Always goes to the closest stop that is left. Quick, but tends to leave far ones for last. */
export function nearestNeighbour(distances: Distances): Tour {
  const left = distances.map((_, stop) => stop).slice(1);
  const tour: number[] = [];
  let at = 0;
  while (left.length > 0) {
    let best = 0;
    for (let i = 1; i < left.length; i++) {
      if (between(distances, at, left[i]!) < between(distances, at, left[best]!)) best = i;
    }
    [at] = left.splice(best, 1) as [number];
    tour.push(at);
  }
  return tour;
}

/**
 * 2-opt: walks part of the tour backwards wherever that makes it shorter, until no
 * such change is left. Every change saves at least one whole step, so this ends.
 */
export function twoOpt(distances: Distances, tour: Tour): Tour {
  const route = [0, ...tour, 0];
  let isImproved = true;
  while (isImproved) {
    isImproved = false;
    for (let first = 1; first < route.length - 2; first++) {
      for (let last = first + 1; last < route.length - 1; last++) {
        const [before, start, end, after] = [
          route[first - 1]!,
          route[first]!,
          route[last]!,
          route[last + 1]!,
        ];
        const now = between(distances, before, start) + between(distances, end, after);
        const turned = between(distances, before, end) + between(distances, start, after);
        if (turned < now) {
          route.splice(first, last - first + 1, ...route.slice(first, last + 1).reverse());
          isImproved = true;
        }
      }
    }
  }
  return route.slice(1, -1);
}

/** Improves every starting tour and keeps the shortest result. The first one wins a tie. */
export function bestTour(distances: Distances, starts: readonly Tour[]): Tour {
  const tours = starts.map((start) => twoOpt(distances, start));
  return tours.reduce((best, tour) =>
    tourLength(distances, tour) < tourLength(distances, best) ? tour : best,
  );
}
