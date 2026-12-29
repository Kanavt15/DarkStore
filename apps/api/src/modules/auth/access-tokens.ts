import { ROLES } from '@darkstore/contracts';
import { errors, jwtVerify, SignJWT } from 'jose';
import { z } from 'zod';

const ISSUER = 'darkstore';
const ALGORITHM = 'HS256';

const claimsSchema = z.object({
  sub: z.uuid(),
  exp: z.int(),
  role: z.enum(ROLES),
  storeId: z.uuid().nullable(),
});

export interface AuthUser {
  id: string;
  role: (typeof ROLES)[number];
  storeId: string | null;
}

export interface Session {
  user: AuthUser;
  expiresAt: Date;
}

/**
 * Access tokens are checked without a database call. The cost is that a role
 * change or sign-out elsewhere takes effect only when the token expires.
 */
export function createAccessTokens(options: { secret: string; ttlSeconds: number }) {
  const key = new TextEncoder().encode(options.secret);
  return {
    issue: (user: AuthUser): Promise<string> =>
      new SignJWT({ role: user.role, storeId: user.storeId })
        .setProtectedHeader({ alg: ALGORITHM })
        .setSubject(user.id)
        .setIssuer(ISSUER)
        .setIssuedAt()
        .setExpirationTime(Math.floor(Date.now() / 1000) + options.ttlSeconds)
        .sign(key),

    /** Returns the session, or undefined when the token is missing, forged or expired. */
    async verify(token: string | undefined): Promise<Session | undefined> {
      if (!token) return undefined;
      try {
        const { payload } = await jwtVerify(token, key, {
          algorithms: [ALGORITHM],
          issuer: ISSUER,
        });
        const { sub, exp, role, storeId } = claimsSchema.parse(payload);
        return { user: { id: sub, role, storeId }, expiresAt: new Date(exp * 1000) };
      } catch (error) {
        if (error instanceof errors.JOSEError || error instanceof z.ZodError) return undefined;
        throw error;
      }
    },
  };
}

export type AccessTokens = ReturnType<typeof createAccessTokens>;
