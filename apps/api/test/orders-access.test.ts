import type { OrderList } from '@darkstore/contracts';
import { orders, stores } from '@darkstore/db';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ACCESS_COOKIE } from '../src/modules/auth/cookies';
import { startTestApp, type TestApp } from './helpers';
import { openShop, type ErrorBody, type Shop } from './shop-helpers';

let api: TestApp;
let shop: Shop;
let mine: Awaited<ReturnType<Shop['unpaidOrder']>>;
let stranger: { id: string; cookie: string };

beforeAll(async () => {
  api = await startTestApp();
  shop = await openShop(api);
  mine = await shop.unpaidOrder();
  [stranger] = (await shop.customers(1)) as [typeof stranger];
});
afterAll(async () => {
  await shop.close();
  await api.stop();
});

const orderRow = async () => {
  const [row] = await api.db.select().from(orders).where(eq(orders.id, mine.orderId));
  return row;
};
const staffCookie = async (role: 'MANAGER' | 'PICKER', storeId: string) => {
  const token = await api.accessTokens.issue({ id: stranger.id, role, storeId });
  return `${ACCESS_COOKIE}=${token}`;
};

describe("another customer's order", () => {
  it('cannot be reached through any order endpoint', async () => {
    const before = await orderRow();
    // Taken from the app itself, so a new order endpoint is covered as soon as it exists.
    const routes = api.routes.filter((route) => route.path.includes(':orderId'));
    expect(routes.length).toBeGreaterThanOrEqual(5);

    for (const { method, path } of routes) {
      const url = path.replace(':orderId', mine.orderId);
      const response = await shop.call(method.toUpperCase(), url, {
        cookie: stranger.cookie,
        body:
          method === 'get'
            ? undefined
            : { outcome: 'success', providerPaymentId: 'x', signature: 'x' },
      });
      expect(response.status, `${method} ${path}`).toBe(404);
      expect((response.body as ErrorBody).error.code).toBe('ORDER_NOT_FOUND');
    }
    expect(await orderRow()).toEqual(before);
  });

  it('looks exactly like an order that does not exist', async () => {
    const get = (id: string) => shop.call('GET', `/api/orders/${id}`, { cookie: stranger.cookie });
    const theirs = await get(mine.orderId);
    const missing = await get('00000000-0000-4000-8000-000000000000');
    expect((theirs.body as ErrorBody).error).toEqual((missing.body as ErrorBody).error);
    expect(theirs.status).toBe(missing.status);
  });

  it('is not in their list', async () => {
    const list = async (cookie: string) =>
      ((await shop.call('GET', '/api/orders', { cookie })).body as OrderList).orders;
    expect(await list(stranger.cookie)).toEqual([]);
    expect(await list(mine.buyer.cookie)).toMatchObject([{ id: mine.orderId, unitCount: 1 }]);
  });
});

describe('staff', () => {
  const view = (cookie: string) => shop.call('GET', `/api/orders/${mine.orderId}`, { cookie });

  it('can see orders of their own store, if they manage it', async () => {
    expect((await view(await staffCookie('MANAGER', api.storeId))).status).toBe(200);
    expect((await view(await staffCookie('PICKER', api.storeId))).status).toBe(403);

    const [other] = await api.db
      .insert(stores)
      .values({ name: 'Another store', layout: { rows: ['###', '#P#', '###'] } })
      .returning();
    expect((await view(await staffCookie('MANAGER', other!.id))).status).toBe(404);
  });

  it('cannot act as the customer', async () => {
    const cookie = await staffCookie('MANAGER', api.storeId);
    const response = await shop.call('POST', `/api/orders/${mine.orderId}/cancel`, { cookie });
    expect(response.status).toBe(403);
  });
});
