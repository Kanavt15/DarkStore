import { describe, expect, it } from 'vitest';
import { loginRequestSchema } from './auth';

describe('loginRequestSchema', () => {
  it('normalises the email so lookups match the stored value', () => {
    const parsed = loginRequestSchema.parse({ email: '  Picker@DarkStore.test ', password: 'x' });
    expect(parsed.email).toBe('picker@darkstore.test');
  });

  it.each([
    ['not an email', { email: 'nope', password: 'x' }],
    ['empty password', { email: 'a@b.test', password: '' }],
    ['oversized password', { email: 'a@b.test', password: 'x'.repeat(201) }],
    ['missing fields', {}],
  ])('rejects %s', (_label, input) => {
    expect(loginRequestSchema.safeParse(input).success).toBe(false);
  });
});
