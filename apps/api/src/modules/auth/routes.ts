import { loginRequestSchema, type SessionResponse, type SessionUser } from '@darkstore/contracts';
import { users, type Database } from '@darkstore/db';
import { hashPassword, verifyPassword } from '@darkstore/db/passwords';
import { eq } from 'drizzle-orm';
import type { Request, Response } from 'express';
import type { Redis } from 'ioredis';
import type { Config } from '../../platform/config';
import { HttpError, unauthenticated } from '../../platform/errors';
import { createLimiter } from '../../platform/rate-limit';
import { currentUser, type Route } from '../../platform/routes';
import type { AccessTokens } from './access-tokens';
import { REFRESH_COOKIE, sessionCookies } from './cookies';
import { createRefreshTokens } from './refresh-tokens';

const LOGIN_WINDOW_SECONDS = 15 * 60;
export const FAILURES_PER_ACCOUNT = 10;
const ATTEMPTS_PER_ADDRESS = 100;

export function authRoutes(deps: {
  db: Database;
  redis: Redis;
  config: Config;
  accessTokens: AccessTokens;
}): Route[] {
  const { db, redis, config, accessTokens } = deps;
  const cookies = sessionCookies(config);
  const refreshTokens = createRefreshTokens(db, { ttlSeconds: config.REFRESH_TOKEN_TTL_SECONDS });

  // Keyed by address and email together, so a stranger cannot lock someone out.
  const accountLimiter = createLimiter(redis, {
    name: 'login-account',
    points: FAILURES_PER_ACCOUNT,
    windowSeconds: LOGIN_WINDOW_SECONDS,
  });
  const addressLimiter = createLimiter(redis, {
    name: 'login-address',
    points: ATTEMPTS_PER_ADDRESS,
    windowSeconds: LOGIN_WINDOW_SECONDS,
  });

  // Verified when the email is unknown, so response times do not reveal which emails exist.
  const decoyHash = hashPassword('no account uses this password');

  async function startSession(res: Response, user: SessionUser, refreshToken: string) {
    const accessToken = await accessTokens.issue(user);
    cookies.set(res, { accessToken, refreshToken });
    const body: SessionResponse = { user };
    res.json(body);
  }

  async function findUser(id: string): Promise<SessionUser | undefined> {
    const [user] = await db
      .select({
        id: users.id,
        email: users.email,
        name: users.name,
        role: users.role,
        storeId: users.storeId,
      })
      .from(users)
      .where(eq(users.id, id));
    return user;
  }

  const readRefreshCookie = (req: Request) =>
    (req.cookies as Record<string, string | undefined>)[REFRESH_COOKIE];

  return [
    {
      method: 'post',
      path: '/api/auth/login',
      access: 'public',
      handler: async (req, res) => {
        const { email, password } = loginRequestSchema.parse(req.body);
        const address = req.ip ?? 'unknown';
        const accountKey = `${address}:${email}`;
        await addressLimiter.consume(address);
        await accountLimiter.consume(accountKey);

        const [found] = await db.select().from(users).where(eq(users.email, email));
        const matches = await verifyPassword(found?.passwordHash ?? (await decoyHash), password);
        if (!found || !matches) {
          throw new HttpError(401, 'INVALID_CREDENTIALS', 'That email and password do not match');
        }

        await accountLimiter.reset(accountKey);
        const { id, name, role, storeId } = found;
        await startSession(res, { id, email, name, role, storeId }, await refreshTokens.start(id));
      },
    },
    {
      method: 'post',
      path: '/api/auth/refresh',
      // Public because the access token has usually expired; the refresh cookie is the credential.
      access: 'public',
      handler: async (req, res) => {
        const token = readRefreshCookie(req);
        const result = token ? await refreshTokens.rotate(token) : undefined;
        if (result?.outcome === 'reused') {
          req.log.warn({ userId: result.userId }, 'Refresh token reused; session revoked');
        }
        const user = result?.outcome === 'rotated' ? await findUser(result.userId) : undefined;
        if (result?.outcome !== 'rotated' || !user) {
          cookies.clear(res);
          throw unauthenticated();
        }
        await startSession(res, user, result.token);
      },
    },
    {
      method: 'post',
      path: '/api/auth/logout',
      access: 'public',
      handler: async (req, res) => {
        const token = readRefreshCookie(req);
        if (token) await refreshTokens.revoke(token);
        cookies.clear(res);
        res.status(204).end();
      },
    },
    {
      method: 'get',
      path: '/api/auth/me',
      access: 'signed-in',
      handler: async (req, res) => {
        const user = await findUser(currentUser(req).id);
        if (!user) throw unauthenticated();
        const body: SessionResponse = { user };
        res.json(body);
      },
    },
  ];
}
