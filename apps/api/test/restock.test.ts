import { randomUUID } from 'node:crypto';
import type { ManagerOverview, RestockPlan } from '@darkstore/contracts';
import { hourlyDemand, inventory, restocks, stockMovements, stores } from '@darkstore/db';
import { and, eq } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { HOUR_MS } from '../src/modules/forecast/provider';
import { startTestApp, type TestApp } from './helpers';
import { errorCode, type Staff } from './picker-helpers';
import { expectStockToBalance, openShop, type Shop } from './shop-helpers';

let api: TestApp;
let shop: Shop;
let manager: Staff;
/** Sells one unit every hour. */
let steady: string;
beforeAll(async () => {
  api = await startTestApp();
  shop = await openShop(api);
  manager = await shop.staff('MANAGER');
  steady = (await shop.productsWithStock([10]))[0]!.id;
  const thisHour = Math.floor(Date.now() / HOUR_MS) * HOUR_MS;
  // Reaches past the present, in case an hour ends while the tests run.
  await api.db.insert(hourlyDemand).values(
    Array.from({ length: 50 }, (_, index) => ({
      storeId: api.storeId,
      productId: steady,
      hour: new Date(thisHour + (1 - index) * HOUR_MS),
      source: 'ORDERS' as const,
      units: 1,
    })),
  );
});
afterEach(() => expectStockToBalance(api));
afterAll(async () => {
  await shop.close();
  await api.stop();
});

const planFor = async (user = manager) => {
  const response = await shop.call('GET', '/api/manager/restock', { cookie: user.cookie });
  expect(response.status).toBe(200);
  return response.body as RestockPlan;
};
const deliver = (
  items: { productId: string; qty: number }[],
  id: string = randomUUID(),
  user = manager,
) => shop.call('PUT', `/api/manager/deliveries/${id}`, { cookie: user.cookie, body: { items } });
const newProduct = async (stock: number) => (await shop.productsWithStock([stock]))[0]!.id;
const setThreshold = (productId: string, lowStockThreshold: number) =>
  api.db.update(inventory).set({ lowStockThreshold }).where(eq(inventory.productId, productId));

describe('the restock plan', () => {
  it('suggests enough for the coming day and says when the shelf will be empty', async () => {
    await setThreshold(steady, 4);
    const plan = await planFor();
    expect(plan.forecast).toMatchObject({ source: 'MOVING_AVERAGE', includesDemoHistory: false });
    expect(plan.forecast.hourlyUnits).toEqual(Array(24).fill(1));

    const item = plan.items.find(({ productId }) => productId === steady)!;
    expect(item).toMatchObject({ onHand: 10, reserved: 0, expectedUnits: 24 });
    expect(item.suggestedUnits).toBe(24 + 4 + 1 - 10);
    expect(item.emptyAt).toBe(
      new Date(Date.parse(plan.forecast.from) + 10 * HOUR_MS).toISOString(),
    );
  });

  it('counts units held for orders as gone', async () => {
    const { productIds } = await shop.paidOrder([4], 10);
    await setThreshold(productIds[0]!, 8);
    const item = (await planFor()).items.find(({ productId }) => productId === productIds[0]);
    expect(item).toMatchObject({ onHand: 10, reserved: 4, suggestedUnits: 3, emptyAt: null });
  });

  it('lists what runs out first at the top, and leaves out what lasts', async () => {
    const [gone, plenty] = [await newProduct(0), await newProduct(500)];
    const { items } = await planFor();
    expect(items[0]!.productId).toBe(gone);
    expect(Date.parse(items[0]!.emptyAt!)).toBeLessThanOrEqual(Date.now());
    expect(items[1]!.productId).toBe(steady);
    expect(items.slice(2).every((item) => item.emptyAt === null)).toBe(true);
    expect(items.map((item) => item.productId)).not.toContain(plenty);
  });
});

describe('a delivery', () => {
  it('goes on the shelves, into the ledger and off the plan', async () => {
    const [first, second] = [await newProduct(1), await newProduct(2)];
    const id = randomUUID();
    const response = await deliver(
      [
        { productId: first, qty: 100 },
        { productId: second, qty: 50 },
      ],
      id,
    );
    expect(response.status).toBe(200);
    const listed = (response.body as RestockPlan).items.map((item) => item.productId);
    expect(listed).not.toContain(first);
    expect(await shop.stockOf(first)).toEqual({ onHand: 101, reserved: 0 });
    expect(await shop.stockOf(second)).toEqual({ onHand: 52, reserved: 0 });

    const booked = await api.db
      .select()
      .from(stockMovements)
      .where(and(eq(stockMovements.restockId, id), eq(stockMovements.productId, first)));
    expect(booked).toMatchObject([
      { deltaOnHand: 100, deltaReserved: 0, reason: 'RESTOCK', actorId: manager.id },
    ]);
  });

  it('is added once, however often it is sent', async () => {
    const productId = await newProduct(5);
    const id = randomUUID();
    const send = () => deliver([{ productId, qty: 7 }], id);
    const together = await Promise.all(Array.from({ length: 10 }, send));
    expect(together.map((response) => response.status)).toEqual(Array(10).fill(200));
    await send();
    expect(await shop.stockOf(productId)).toEqual({ onHand: 12, reserved: 0 });
    expect(await api.db.select().from(restocks).where(eq(restocks.id, id))).toHaveLength(1);
  });

  it('ends a low stock alert', async () => {
    const productId = await newProduct(0);
    const isLow = async () => {
      const { body } = await shop.call('GET', '/api/manager/overview', { cookie: manager.cookie });
      return (body as ManagerOverview).lowStock.some((item) => item.productId === productId);
    };
    expect(await isLow()).toBe(true);
    await deliver([{ productId, qty: 100 }]);
    expect(await isLow()).toBe(false);
  });

  it('is refused whole if one product is unknown, and can then be corrected', async () => {
    const productId = await newProduct(5);
    const id = randomUUID();
    const wrong = await deliver(
      [
        { productId, qty: 7 },
        { productId: randomUUID(), qty: 1 },
      ],
      id,
    );
    expect([wrong.status, errorCode(wrong)]).toEqual([404, 'PRODUCT_NOT_FOUND']);
    expect(await shop.stockOf(productId)).toEqual({ onHand: 5, reserved: 0 });
    expect((await deliver([{ productId, qty: 7 }], id)).status).toBe(200);
    expect(await shop.stockOf(productId)).toEqual({ onHand: 12, reserved: 0 });
  });

  it('cannot reach the shelves of another store', async () => {
    const [store] = await api.db
      .insert(stores)
      .values({ name: 'Another store', layout: { rows: ['###', '#P#', '###'] } })
      .returning();
    const outsider = await shop.staff('MANAGER', store!.id);
    const productId = await newProduct(5);
    expect((await deliver([{ productId, qty: 7 }], randomUUID(), outsider)).status).toBe(404);
    expect(await shop.stockOf(productId)).toEqual({ onHand: 5, reserved: 0 });
    const plan = await planFor(outsider);
    expect(plan).toMatchObject({ store: { name: 'Another store' }, items: [] });
    expect(plan.forecast.hourlyUnits).toEqual(Array(24).fill(0));
  });

  it('needs sensible quantities', async () => {
    const productId = await newProduct(5);
    const refused = [
      [],
      [{ productId, qty: 0 }],
      [{ productId, qty: -5 }],
      [{ productId, qty: 1.5 }],
      [{ productId, qty: 1_001 }],
      [
        { productId, qty: 1 },
        { productId: productId.toUpperCase(), qty: 1 },
      ],
    ];
    for (const items of refused) expect((await deliver(items)).status).toBe(400);
    expect((await deliver([{ productId, qty: 1 }], 'not-an-id')).status).toBe(404);
    expect(await shop.stockOf(productId)).toEqual({ onHand: 5, reserved: 0 });
  });

  it('can arrive in the middle of a run on the same products', async () => {
    const lines = await shop.productsWithStock([20, 20, 20]);
    const buyers = await shop.customers(40);
    const cart = lines.map(({ id }) => ({ id, qty: 1 }));
    await shop.fillCarts(buyers, cart);
    const items = lines.map(({ id }) => ({ productId: id, qty: 5 }));
    const [orders, deliveries] = await Promise.all([
      Promise.all(buyers.map((buyer) => shop.checkout(buyer, 60_000))),
      // In the opposite order, which must not end in a deadlock.
      Promise.all([deliver(items), deliver(items.toReversed())]),
    ]);
    expect(deliveries.map((response) => response.status)).toEqual([200, 200]);
    const sold = orders.filter((response) => response.status === 201).length;
    expect(sold).toBeGreaterThanOrEqual(20);
    for (const { id } of lines) {
      expect(await shop.stockOf(id)).toEqual({ onHand: 30, reserved: sold });
    }
  });
});
