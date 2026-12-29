import type { RequestHandler } from 'express';
import { HttpError } from './errors';

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

/**
 * Blocks cross-site request forgery. Browsers always send Origin on cross-site
 * writes, so a request without one is not a browser acting on a user's cookies.
 */
export function originCheck(allowedOrigins: string[]): RequestHandler {
  const allowed = new Set(allowedOrigins);
  return (req, _res, next) => {
    const { origin } = req.headers;
    if (!SAFE_METHODS.has(req.method) && origin !== undefined && !allowed.has(origin)) {
      throw new HttpError(403, 'ORIGIN_NOT_ALLOWED', 'This request came from an unknown site');
    }
    next();
  };
}
