import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { refreshTokens, type Database, type Queryable } from '@darkstore/db';
import { and, eq, isNotNull, isNull } from 'drizzle-orm';

/** Two tabs may refresh with the same token at once; only later reuse looks like theft. */
export const REUSE_GRACE_MS = 10_000;

const hashToken = (token: string) => createHash('sha256').update(token).digest('hex');

async function insertToken(
  db: Queryable,
  values: { userId: string; familyId: string; expiresAt: Date },
): Promise<string> {
  const token = randomBytes(32).toString('base64url');
  await db.insert(refreshTokens).values({ ...values, tokenHash: hashToken(token) });
  return token;
}

async function revokeFamily(db: Queryable, familyId: string): Promise<void> {
  await db
    .update(refreshTokens)
    .set({ revokedAt: new Date() })
    .where(and(eq(refreshTokens.familyId, familyId), isNull(refreshTokens.revokedAt)));
}

export type RotationResult =
  | { outcome: 'rotated'; userId: string; token: string }
  | { outcome: 'invalid' }
  | { outcome: 'reused'; userId: string };

export function createRefreshTokens(db: Database, options: { ttlSeconds: number }) {
  const expiry = () => new Date(Date.now() + options.ttlSeconds * 1000);

  return {
    /** Starts a new family, which represents one sign-in on one device. */
    start: (userId: string) =>
      insertToken(db, { userId, familyId: randomUUID(), expiresAt: expiry() }),

    /**
     * Swaps a token for a new one. Outcomes are returned rather than thrown, because
     * throwing would roll back the revocation that a reused token must cause.
     */
    rotate: (token: string): Promise<RotationResult> =>
      db.transaction(async (tx): Promise<RotationResult> => {
        const [current] = await tx
          .select()
          .from(refreshTokens)
          .where(eq(refreshTokens.tokenHash, hashToken(token)))
          .for('update');
        if (!current || current.expiresAt <= new Date()) return { outcome: 'invalid' };

        // Checking the whole family also catches a token issued while it was being revoked.
        const [revoked] = await tx
          .select({ id: refreshTokens.id })
          .from(refreshTokens)
          .where(
            and(eq(refreshTokens.familyId, current.familyId), isNotNull(refreshTokens.revokedAt)),
          )
          .limit(1);
        if (revoked) return { outcome: 'invalid' };

        const { userId, familyId, usedAt } = current;
        if (usedAt && Date.now() - usedAt.getTime() > REUSE_GRACE_MS) {
          await revokeFamily(tx, familyId);
          return { outcome: 'reused', userId };
        }
        if (!usedAt) {
          await tx
            .update(refreshTokens)
            .set({ usedAt: new Date() })
            .where(eq(refreshTokens.id, current.id));
        }
        const next = await insertToken(tx, { userId, familyId, expiresAt: expiry() });
        return { outcome: 'rotated', userId, token: next };
      }),

    /** Signs out the login this token belongs to. Unknown tokens are ignored. */
    async revoke(token: string): Promise<void> {
      const [row] = await db
        .select({ familyId: refreshTokens.familyId })
        .from(refreshTokens)
        .where(eq(refreshTokens.tokenHash, hashToken(token)));
      if (row) await revokeFamily(db, row.familyId);
    },
  };
}
