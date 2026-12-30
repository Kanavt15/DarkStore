import { cellsWalked, type Cell, type Walk } from '@darkstore/contracts';

export const isWalking = (walk: Walk, now: number): boolean =>
  cellsWalked(walk, now) < walk.nextStop;

/**
 * Where a picker would be by now. Nobody is tracked: this assumes they set off after the
 * last item they checked and walk the planned route. Falls between two cells mid-step.
 */
export function walkPosition(walk: Walk, now: number): Cell {
  const done = cellsWalked(walk, now);
  const from = walk.path[Math.floor(done)]!;
  const to = walk.path[Math.ceil(done)]!;
  const part = done % 1;
  return { x: from.x + (to.x - from.x) * part, y: from.y + (to.y - from.y) * part };
}
