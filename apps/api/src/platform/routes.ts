import type { Role } from '@darkstore/contracts';
import type { Express, Request, RequestHandler } from 'express';
import { ACCESS_COOKIE } from '../modules/auth/cookies';
import type { AccessTokens, AuthUser } from '../modules/auth/access-tokens';
import { forbidden, unauthenticated } from './errors';

declare global {
  // The only way Express's types can be extended.
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      user?: AuthUser;
    }
  }
}

/** Who may call a route: anyone, anyone signed in, or only the listed roles. */
export type Access = 'public' | 'signed-in' | readonly Role[];

export interface Route {
  method: 'get' | 'post' | 'put' | 'patch' | 'delete';
  path: string;
  /** Required, so a route cannot be added without deciding who may use it. */
  access: Access;
  handler: RequestHandler;
}

/** The signed-in user. Only call this from routes that are not public. */
export function currentUser(req: Request): AuthUser {
  if (!req.user) throw unauthenticated();
  return req.user;
}

/** The store a staff member works in; every staff query is limited to it. */
export function currentStoreId(req: Request): string {
  const { storeId } = currentUser(req);
  if (!storeId) throw forbidden();
  return storeId;
}

function guard(access: Access, tokens: AccessTokens): RequestHandler {
  return async (req, _res, next) => {
    if (access !== 'public') {
      const cookies = req.cookies as Record<string, string | undefined>;
      const user = await tokens.verify(cookies[ACCESS_COOKIE]);
      if (!user) throw unauthenticated();
      if (access !== 'signed-in' && !access.includes(user.role)) throw forbidden();
      req.user = user;
    }
    next();
  };
}

export function mountRoutes(app: Express, routes: Route[], tokens: AccessTokens): void {
  for (const { method, path, access, handler } of routes) {
    app[method](path, guard(access, tokens), handler);
  }
}
