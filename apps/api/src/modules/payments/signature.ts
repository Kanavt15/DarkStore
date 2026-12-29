import { createHmac, timingSafeEqual } from 'node:crypto';

export const sign = (secret: string, message: string | Buffer): string =>
  createHmac('sha256', secret).update(message).digest('hex');

/** Compares in constant time, so response times do not leak the expected signature. */
export function isSignedWith(
  secret: string,
  message: string | Buffer,
  signature: string | string[] | undefined,
): boolean {
  if (typeof signature !== 'string') return false;
  const expected = Buffer.from(sign(secret, message));
  const actual = Buffer.from(signature);
  return expected.length === actual.length && timingSafeEqual(expected, actual);
}
