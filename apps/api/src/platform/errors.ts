import type { ApiErrorBody } from '@darkstore/contracts';
import type { ErrorRequestHandler, RequestHandler } from 'express';
import { z, ZodError } from 'zod';
import type { Metrics } from './metrics';

/** An error whose message is safe to show to the caller. */
export class HttpError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly details?: unknown,
  ) {
    super(message);
  }
}

export class RateLimitedError extends HttpError {
  constructor(readonly retryAfterSeconds: number) {
    super(429, 'RATE_LIMITED', 'Too many attempts. Wait a while, then retry.', {
      retryAfterSeconds,
    });
  }
}

export const unauthenticated = () => new HttpError(401, 'UNAUTHENTICATED', 'Sign in to continue');
export const forbidden = () =>
  new HttpError(403, 'FORBIDDEN', 'Your account does not have access to this');

export const notFoundHandler: RequestHandler = () => {
  throw new HttpError(404, 'NOT_FOUND', 'There is nothing at this address');
};

function toHttpError(error: unknown): HttpError | undefined {
  if (error instanceof HttpError) return error;
  if (error instanceof ZodError) {
    const { fieldErrors } = z.flattenError(error);
    return new HttpError(400, 'VALIDATION_FAILED', 'Check the highlighted fields', fieldErrors);
  }
  // Express's body parser marks its own errors with a client status and `expose`.
  if (error instanceof Error && 'expose' in error && error.expose && 'status' in error) {
    return new HttpError(Number(error.status), 'BAD_REQUEST', 'The request could not be read');
  }
  return undefined;
}

export const errorHandler =
  (metrics: Metrics): ErrorRequestHandler =>
  (error, req, res, next) => {
    if (res.headersSent) {
      next(error);
      return;
    }
    const known = toHttpError(error);
    if (!known) req.log.error({ err: error as unknown }, 'Unhandled error');

    if (known instanceof RateLimitedError) res.set('Retry-After', String(known.retryAfterSeconds));

    const { status, code, message, details } =
      known ?? new HttpError(500, 'INTERNAL_ERROR', 'Something went wrong on our side');
    metrics.errors.inc({ code });
    const body: ApiErrorBody = { error: { code, message, details }, requestId: req.id as string };
    res.status(status).json(body);
  };
