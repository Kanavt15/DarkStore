import { findCells, isWalkable, type Cell, type StoreLayout } from '@darkstore/contracts';

const DIRECTIONS: readonly Cell[] = [
  { x: 1, y: 0 },
  { x: -1, y: 0 },
  { x: 0, y: 1 },
  { x: 0, y: -1 },
];
const move = (from: Cell, by: Cell): Cell => ({ x: from.x + by.x, y: from.y + by.y });

export interface Floor {
  /** The packing station, where every trip starts and ends. */
  start: Cell;
  /** Metres to walk around shelves and walls. The same in both directions. */
  distance: (from: Cell, to: Cell) => number;
  /** The cells of a shortest walk, including both ends. */
  walk: (from: Cell, to: Cell) => Cell[];
}

/** Answers questions about walking on a store floor, using breadth-first search. */
export function openFloor(layout: StoreLayout): Floor {
  const width = layout.rows[0]!.length;
  const indexOf = ({ x, y }: Cell) => y * width + x;
  const searches = new Map<number, Int32Array>();

  /** Steps from every cell to the target, or -1 where there is no way. */
  function stepsTo(target: Cell): Int32Array {
    const known = searches.get(indexOf(target));
    if (known) return known;

    const steps = new Int32Array(width * layout.rows.length).fill(-1);
    steps[indexOf(target)] = 0;
    const queue = [target];
    // The queue grows while it is read, so this visits cells nearest first.
    for (const cell of queue) {
      for (const direction of DIRECTIONS) {
        const next = move(cell, direction);
        if (isWalkable(layout, next) && steps[indexOf(next)] === -1) {
          steps[indexOf(next)] = steps[indexOf(cell)]! + 1;
          queue.push(next);
        }
      }
    }
    searches.set(indexOf(target), steps);
    return steps;
  }

  function distance(from: Cell, to: Cell): number {
    const isPossible = isWalkable(layout, from) && isWalkable(layout, to);
    const steps = isPossible ? stepsTo(to)[indexOf(from)]! : -1;
    if (steps === -1) {
      throw new Error(`There is no way from ${from.x},${from.y} to ${to.x},${to.y}`);
    }
    return steps;
  }

  function walk(from: Cell, to: Cell): Cell[] {
    let left = distance(from, to);
    const steps = stepsTo(to);
    const cells = [from];
    let cell = from;
    let heading: Cell | undefined;
    while (left > 0) {
      left--;
      const isCloser = (direction: Cell) => {
        const next = move(cell, direction);
        return isWalkable(layout, next) && steps[indexOf(next)] === left;
      };
      // People walk straight on when they can, instead of zigzagging down an aisle.
      if (!heading || !isCloser(heading)) heading = DIRECTIONS.find(isCloser)!;
      cell = move(cell, heading);
      cells.push(cell);
    }
    return cells;
  }

  return { start: findCells(layout, 'P')[0]!, distance, walk };
}
