import { expect, it } from 'vitest';
import { formatPaise } from './money';

it.each([
  [0, '₹0'],
  [4_500, '₹45'],
  [4_550, '₹45.50'],
  [12_345_600, '₹1,23,456'],
])('shows %i paise as %s', (paise, text) => {
  expect(formatPaise(paise)).toBe(text);
});
