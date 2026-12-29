import type { BoardStatus } from '@darkstore/contracts';

/** What each stage means to the people running the store. */
export const BOARD_TEXT: Record<BoardStatus, string> = {
  PAID: 'Waiting for a picker',
  PICKING: 'Being picked',
  PACKED: 'Packed',
  OUT_FOR_DELIVERY: 'On the way',
};
