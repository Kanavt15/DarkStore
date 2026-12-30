import { describe, expect, it } from 'vitest';
import { formatMoment, formatTime, timeLeft } from './due';

const DUE = '2026-12-30T10:00:00.000Z';
const at = (time: string) => timeLeft(DUE, new Date(`2026-12-30T${time}Z`).getTime());

describe('formatMoment', () => {
  // Local times, because today ends at midnight where the store is.
  const evening = new Date(2026, 11, 30, 21, 0);
  it('says tomorrow once midnight is past', () => {
    const later = new Date(2026, 11, 30, 23, 59).toISOString();
    const morning = new Date(2026, 11, 31, 8, 15).toISOString();
    expect(formatMoment(later, evening.getTime())).toBe(formatTime(later));
    expect(formatMoment(morning, evening.getTime())).toBe(`${formatTime(morning)} tomorrow`);
  });
});

describe('timeLeft', () => {
  it.each([
    ['09:50:00', '10 min left', false],
    ['09:50:01', '9 min left', false],
    ['09:59:01', 'Under a minute left', false],
    ['10:00:00', 'Under a minute left', false],
    ['10:00:05', '1 min late', true],
    ['10:02:01', '3 min late', true],
  ])('at %s says %s', (time, text, isLate) => {
    expect(at(time)).toEqual({ text, isLate });
  });
});
