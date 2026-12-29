import type { CookieOptions, Response } from 'express';
import type { Config } from '../../platform/config';

export const ACCESS_COOKIE = 'ds_access';
export const REFRESH_COOKIE = 'ds_refresh';

export function sessionCookies(config: Config) {
  const secure = config.NODE_ENV === 'production';
  const access: CookieOptions = { httpOnly: true, secure, sameSite: 'lax', path: '/' };
  // Sent only to the auth endpoints, which are the only ones that need it.
  const refresh: CookieOptions = {
    httpOnly: true,
    secure,
    sameSite: 'strict',
    path: '/api/auth',
  };

  return {
    set(res: Response, tokens: { accessToken: string; refreshToken: string }) {
      res.cookie(ACCESS_COOKIE, tokens.accessToken, {
        ...access,
        maxAge: config.ACCESS_TOKEN_TTL_SECONDS * 1000,
      });
      res.cookie(REFRESH_COOKIE, tokens.refreshToken, {
        ...refresh,
        maxAge: config.REFRESH_TOKEN_TTL_SECONDS * 1000,
      });
    },
    clear(res: Response) {
      res.clearCookie(ACCESS_COOKIE, access);
      res.clearCookie(REFRESH_COOKIE, refresh);
    },
  };
}
