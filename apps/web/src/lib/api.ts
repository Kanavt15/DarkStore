import { apiErrorSchema } from '@darkstore/contracts';
import type { z } from 'zod';

export class ApiError extends Error {
  constructor(
    /** 0 when the server could not be reached at all. */
    readonly status: number,
    readonly code: string,
    message: string,
    readonly details?: unknown,
  ) {
    super(message);
  }
}

async function toApiError(response: Response): Promise<ApiError> {
  const body = apiErrorSchema.safeParse(await response.json().catch(() => undefined));
  if (body.success) {
    const { code, message, details } = body.data.error;
    return new ApiError(response.status, code, message, details);
  }
  return new ApiError(response.status, 'UNEXPECTED_RESPONSE', 'The store server is not responding');
}

async function send(path: string, init: RequestInit): Promise<Response> {
  try {
    return await fetch(path, init);
  } catch {
    throw new ApiError(0, 'OFFLINE', 'You appear to be offline');
  }
}

let refreshing: Promise<boolean> | undefined;

/** Requests that expire together share one refresh. */
function refreshSession(): Promise<boolean> {
  refreshing ??= send('/api/auth/refresh', { method: 'POST' })
    .then((response) => response.ok)
    .finally(() => {
      refreshing = undefined;
    });
  return refreshing;
}

interface RequestOptions {
  method?: 'GET' | 'POST' | 'PUT';
  body?: unknown;
  headers?: Record<string, string>;
  /** Turn off where a 401 is an answer, such as a wrong password. */
  refreshOn401?: boolean;
}

async function request(path: string, options: RequestOptions): Promise<Response> {
  const init: RequestInit = { method: options.method ?? 'GET', headers: options.headers };
  if (options.body !== undefined) {
    init.headers = { 'Content-Type': 'application/json', ...options.headers };
    init.body = JSON.stringify(options.body);
  }

  let response = await send(path, init);
  if (response.status === 401 && options.refreshOn401 !== false && (await refreshSession())) {
    response = await send(path, init);
  }
  if (!response.ok) throw await toApiError(response);
  return response;
}

/** Calls the API and checks the answer against the shared schema. */
export async function apiJson<T>(
  path: string,
  schema: z.ZodType<T>,
  options: RequestOptions = {},
): Promise<T> {
  const response = await request(path, options);
  return schema.parse(await response.json());
}

/** For calls that return nothing. */
export async function apiSend(path: string, options: RequestOptions): Promise<void> {
  await request(path, options);
}
