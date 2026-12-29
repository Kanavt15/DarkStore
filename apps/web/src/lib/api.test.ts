import { afterEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { apiJson } from './api';

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status });
const denied = () => json(401, { error: { code: 'UNAUTHENTICATED', message: 'Sign in' } });
const schema = z.object({ ok: z.boolean() });

function stubFetch(answer: (path: string) => Response | Promise<Response>) {
  const calls: string[] = [];
  vi.stubGlobal('fetch', (path: string) => {
    calls.push(path);
    return Promise.resolve(answer(path));
  });
  return calls;
}
afterEach(() => vi.unstubAllGlobals());

describe('apiJson', () => {
  it('refreshes an expired session once for requests that fail together', async () => {
    let fresh = false;
    const calls = stubFetch((path) => {
      if (path !== '/api/auth/refresh') return fresh ? json(200, { ok: true }) : denied();
      fresh = true;
      return json(200, {});
    });

    const answers = await Promise.all([apiJson('/a', schema), apiJson('/b', schema)]);
    expect(answers).toEqual([{ ok: true }, { ok: true }]);
    expect(calls.filter((path) => path === '/api/auth/refresh')).toHaveLength(1);
  });

  it('gives up when the session cannot be refreshed', async () => {
    const calls = stubFetch(denied);
    await expect(apiJson('/a', schema)).rejects.toMatchObject({ status: 401 });
    expect(calls).toEqual(['/a', '/api/auth/refresh']);
  });

  it('does not refresh when a 401 is the answer', async () => {
    const calls = stubFetch(denied);
    await expect(apiJson('/login', schema, { refreshOn401: false })).rejects.toMatchObject({
      code: 'UNAUTHENTICATED',
    });
    expect(calls).toEqual(['/login']);
  });

  it('explains network failures and non-JSON errors', async () => {
    stubFetch(() => Promise.reject(new TypeError('failed')));
    await expect(apiJson('/a', schema)).rejects.toMatchObject({ status: 0, code: 'OFFLINE' });
    stubFetch(() => new Response('<html>', { status: 502 }));
    await expect(apiJson('/a', schema)).rejects.toMatchObject({ status: 502 });
  });
});
