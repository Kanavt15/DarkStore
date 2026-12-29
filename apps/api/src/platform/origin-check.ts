import type { RequestHandler } from 'express';
import { HttpError } from './errors';

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

/**
 * Browsers always send Origin on cross-site writes and on every WebSocket, so a
 * request without one is not a browser acting on a user's cookies.
 */
export const isAllowedOrigin = (allowedOrigins: string[], origin: string | undefined): boolean =>
  origin === undefined || allowedOrigins.includes(origin);

/** Blocks cross-site request forgery. */
export function originCheck(allowedOrigins: string[]): RequestHandler {
  return (req, _res, next) => {
    if (!SAFE_METHODS.has(req.method) && !isAllowedOrigin(allowedOrigins, req.headers.origin)) {
      throw new HttpError(403, 'ORIGIN_NOT_ALLOWED', 'This request came from an unknown site');
    }
    next();
  };
}
