import type { Cell, Walk } from '@darkstore/contracts';

/** An ordinary walking pace. A cell is a metre. */
const CELLS_PER_SECOND = 1.4;

/** How many cells of the path are behind the picker. They wait at the next shelf. */
function progress({ since, nextStop }: Walk, now: number): number {
  const seconds = (now - new Date(since).getTime()) / 1000;
  return Math.min(nextStop, Math.max(0, seconds * CELLS_PER_SECOND));
}

export const isWalking = (walk: Walk, now: number): boolean => progress(walk, now) < walk.nextStop;

/**
 * Where a picker would be by now. Nobody is tracked: this assumes they set off after the
 * last item they checked and walk the planned route. Falls between two cells mid-step.
 */
export function walkPosition(walk: Walk, now: number): Cell {
  const done = progress(walk, now);
  const from = walk.path[Math.floor(done)]!;
  const to = walk.path[Math.ceil(done)]!;
  const part = done % 1;
  return { x: from.x + (to.x - from.x) * part, y: from.y + (to.y - from.y) * part };
}
