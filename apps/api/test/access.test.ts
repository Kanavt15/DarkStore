import type { StorePlan } from '@darkstore/contracts';
import { users } from '@darkstore/db';
import { eq } from 'drizzle-orm';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ACCESS_COOKIE } from '../src/modules/auth/cookies';
import { startTestApp, type TestApp } from './helpers';

let api: TestApp;
beforeAll(async () => {
  api = await startTestApp();
});
afterAll(() => api.stop());

const ROLES = ['CUSTOMER', 'PICKER', 'MANAGER'] as const;

const cookieFor = async (role: (typeof ROLES)[number], storeId: string | null = api.storeId) => {
  const [user] = await api.db.select().from(users).where(eq(users.role, role));
  const token = await api.accessTokens.issue({ id: user!.id, role, storeId });
  return `${ACCESS_COOKIE}=${token}`;
};

describe('route access', () => {
  it('is public only where that was decided on purpose', () => {
    const open = api.routes.filter((route) => route.access === 'public');
    expect(open.map((route) => `${route.method} ${route.path}`).sort()).toEqual([
      'get /api/catalog/categories',
      'get /api/catalog/products',
      'get /health/live',
      'get /health/ready',
      'post /api/auth/login',
      'post /api/auth/logout',
      'post /api/auth/refresh',
      // The caller proves itself with a signature instead of a session.
      'post /api/webhooks/mock',
    ]);
  });

  it('turns anonymous callers away from every other route', async () => {
    const closed = api.routes.filter((route) => route.access !== 'public');
    expect(closed.length).toBeGreaterThan(0);
    for (const { method, path } of closed) {
      const response = await request(api.app)[method](path);
      expect(response.status, `${method} ${path}`).toBe(401);
    }
  });

  it('turns away every role a route does not list', async () => {
    let checked = 0;
    for (const { method, path, access } of api.routes) {
      if (typeof access === 'string') continue;
      for (const role of ROLES.filter((candidate) => !access.includes(candidate))) {
        const response = await request(api.app)
          [method](path)
          .set('Cookie', await cookieFor(role));
        expect(response.status, `${role} ${method} ${path}`).toBe(403);
        checked++;
      }
    }
    expect(checked).toBeGreaterThan(0);
  });

  it('refuses staff routes to an account with no store', async () => {
    await request(api.app)
      .get('/api/manager/overview')
      .set('Cookie', await cookieFor('MANAGER', null))
      .expect(403);
  });
});

describe('the floor plan', () => {
  it('shows staff every shelf where the layout has one', async () => {
    const picker = await api.signIn('picker');
    const { body } = (await picker.get('/api/store/plan').expect(200)) as { body: StorePlan };
    expect(body.shelves).toHaveLength(100);
    expect(body.shelves.every(({ x, y }) => body.layout.rows[y]?.[x] === 'S')).toBe(true);
  });
});
