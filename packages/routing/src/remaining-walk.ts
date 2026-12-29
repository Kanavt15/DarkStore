import type { Cell, StoreLayout } from '@darkstore/contracts';
import { openFloor } from './floor';

/**
 * Every cell from where a picker is (the packing station unless given), past each stop
 * in turn, to the packing station. `nextStop` is where in the path the first stop is.
 */
export function remainingWalk(
  layout: StoreLayout,
  { from, stops }: { from?: Cell; stops: Cell[] },
): { path: Cell[]; nextStop: number } {
  const floor = openFloor(layout);
  const path = [from ?? floor.start];
  let nextStop: number | undefined;
  for (const stop of [...stops, floor.start]) {
    path.push(...floor.walk(path.at(-1)!, stop).slice(1));
    nextStop ??= path.length - 1;
  }
  return { path, nextStop: nextStop! };
}
