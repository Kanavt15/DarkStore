import { findCells, isWalkable, storeLayoutSchema, type Cell } from '@darkstore/contracts';

/**
 * Four double-sided racks on the main floor, and a walled cold room on the
 * right whose only door is the cross aisle in the middle.
 */
export const storeLayout = storeLayoutSchema.parse({
  rows: [
    '############################',
    '#...................#......#',
    '#..SS..SS..SS..SS...#..SS..#',
    '#..SS..SS..SS..SS...#..SS..#',
    '#..SS..SS..SS..SS...#..SS..#',
    '#..SS..SS..SS..SS...#..SS..#',
    '#..SS..SS..SS..SS...#..SS..#',
    '#..........................#',
    '#..SS..SS..SS..SS...#..SS..#',
    '#..SS..SS..SS..SS...#..SS..#',
    '#..SS..SS..SS..SS...#..SS..#',
    '#..SS..SS..SS..SS...#..SS..#',
    '#..SS..SS..SS..SS...#..SS..#',
    '#...................#......#',
    '#..PP...............#......#',
    '############################',
  ],
});

const COLD_ROOM_WALL_X = 20;

export interface ShelfPlan {
  code: string;
  cell: Cell;
  access: Cell;
  isCold: boolean;
}

/** Shelves are lettered by rack side from the left and numbered from the back wall: A-01, A-02... */
export function planShelves(): ShelfPlan[] {
  const cells = findCells(storeLayout, 'S');
  const columns = [...new Set(cells.map((cell) => cell.x))].sort((a, b) => a - b);

  return columns.flatMap((x, column) =>
    cells
      .filter((cell) => cell.x === x)
      .map((cell, bay) => {
        const code = `${String.fromCharCode(65 + column)}-${String(bay + 1).padStart(2, '0')}`;
        const access = [
          { x: x - 1, y: cell.y },
          { x: x + 1, y: cell.y },
        ].find((side) => isWalkable(storeLayout, side));
        if (!access) throw new Error(`Shelf ${code} cannot be reached from an aisle`);
        return { code, cell, access, isCold: x > COLD_ROOM_WALL_X };
      }),
  );
}
