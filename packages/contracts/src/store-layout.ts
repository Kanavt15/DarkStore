import { z } from 'zod';

/**
 * The store floor as rows of single-character cells, each a square metre. Row 0 is the
 * back wall.
 *   #  wall    S  shelf    .  floor    P  packing station
 * People can stand on floor and packing cells only.
 */
export const storeLayoutSchema = z
  .object({ rows: z.array(z.string().regex(/^[#S.P]+$/)).min(3) })
  .refine((layout) => layout.rows.every((row) => row.length === layout.rows[0]?.length), {
    error: 'Every row must be the same width',
  })
  .refine((layout) => layout.rows.some((row) => row.includes('P')), {
    error: 'The layout needs a packing station',
  });
export type StoreLayout = z.infer<typeof storeLayoutSchema>;

export const cellSchema = z.object({ x: z.int(), y: z.int() });
export type Cell = z.infer<typeof cellSchema>;

export function isWalkable(layout: StoreLayout, { x, y }: Cell): boolean {
  const cell = layout.rows[y]?.[x];
  return cell === '.' || cell === 'P';
}

/** Cells of one kind, scanned left to right and top to bottom. */
export function findCells(layout: StoreLayout, kind: 'S' | 'P'): Cell[] {
  return layout.rows.flatMap((row, y) =>
    [...row].flatMap((cell, x) => (cell === kind ? [{ x, y }] : [])),
  );
}
