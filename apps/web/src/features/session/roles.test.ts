import { describe, expect, it } from 'vitest';
import { landingPage } from './roles';

describe('landingPage', () => {
  it.each([
    ['PICKER', undefined, '/pick'],
    ['MANAGER', '/manage/stock', '/manage/stock'],
    ['PICKER', '/manage', '/pick'],
    ['CUSTOMER', 'https://evil.example', '/shop'],
    ['CUSTOMER', '//evil.example', '/shop'],
    ['CUSTOMER', '/shopping-scam', '/shop'],
  ] as const)('sends a %s asking for %s to %s', (role, requested, expected) => {
    expect(landingPage(role, requested)).toBe(expected);
  });
});
