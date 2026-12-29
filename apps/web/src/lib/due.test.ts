import { describe, expect, it } from 'vitest';
import { timeLeft } from './due';

const DUE = '2026-12-30T10:00:00.000Z';
const at = (time: string) => timeLeft(DUE, new Date(`2026-12-30T${time}Z`).getTime());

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
