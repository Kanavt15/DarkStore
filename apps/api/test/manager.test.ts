import type { ManagerOverview, PickerWork, StockList } from '@darkstore/contracts';
import { inventory, orders, pickBatches, stores } from '@darkstore/db';
import { eq } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { startTestApp, type TestApp } from './helpers';
import { pickerActions, type Staff } from './picker-helpers';
import { expectStockToBalance, openShop, type Shop } from './shop-helpers';

let api: TestApp;
let shop: Shop;
let app: ReturnType<typeof pickerActions>;
let manager: Staff;
beforeAll(async () => {
  api = await startTestApp();
  shop = await openShop(api);
  app = pickerActions(shop);
  manager = await shop.staff('MANAGER');
});
afterEach(() => expectStockToBalance(api));
afterAll(async () => {
  await shop.close();
  await api.stop();
});

const overviewFor = async (user = manager) => {
  const response = await shop.call('GET', '/api/manager/overview', { cookie: user.cookie });
  expect(response.status).toBe(200);
  return response.body as ManagerOverview;
};
const stockFor = async (user = manager) => {
  const response = await shop.call('GET', '/api/manager/stock', { cookie: user.cookie });
  expect(response.status).toBe(200);
  return response.body as StockList;
};
const onBoard = async (orderId: string) =>
  (await overviewFor()).orders.find((order) => order.id === orderId);
const otherStore = async (name: string) => {
  const [store] = await api.db
    .insert(stores)
    .values({ name, layout: { rows: ['###', '#P#', '###'] } })
    .returning();
  return store!;
};

describe('the order board', () => {
  it('follows an order from payment until it is delivered or called off', async () => {
    const unpaid = await shop.unpaidOrder();
    expect(await onBoard(unpaid.orderId)).toBeUndefined();

    const { orderId } = await shop.paidOrder([2, 1]);
    const waiting = { id: orderId, status: 'PAID', unitCount: 3, lineCount: 2, checkedCount: 0 };
    expect(await onBoard(orderId)).toMatchObject({ ...waiting, pickerName: null });

    const picker = await shop.staff('PICKER');
    const { body } = await app.start(picker, orderId);
    const [item] = (body as PickerWork).pick!.items;
    await app.resolve(picker, item!.id, item!.qty, 0);
    expect(await onBoard(orderId)).toMatchObject({
      status: 'PICKING',
      checkedCount: 1,
      pickerName: 'Staff',
    });

    await app.findAll(picker);
    await app.pack(picker, orderId);
    expect(await onBoard(orderId)).toMatchObject({ status: 'PACKED', pickerName: 'Staff' });

    await shop.call('POST', `/api/orders/${orderId}/cancel`, { cookie: manager.cookie });
    expect(await onBoard(orderId)).toBeUndefined();
  });

  it('puts what is due first at the top and counts every status', async () => {
    const due = await shop.paidOrder([1]);
    const late = await shop.paidOrder([1]);
    await api.db
      .update(orders)
      .set({ promisedAt: new Date(Date.now() - 60_000) })
      .where(eq(orders.id, late.orderId));
    const overview = await overviewFor();
    const promises = overview.orders.map((order) => order.promisedAt);
    expect(promises).toEqual([...promises].sort());
    const ids = overview.orders.map((order) => order.id);
    expect(ids[0]).toBe(late.orderId);
    expect(ids).toContain(due.orderId);

    for (const [status, total] of Object.entries(overview.orderCounts)) {
      expect(overview.orders.filter((order) => order.status === status)).toHaveLength(total);
    }
    expect(Object.keys(overview.orderCounts)).toEqual([
      'PAID',
      'PICKING',
      'PACKED',
      'OUT_FOR_DELIVERY',
    ]);
  });
});

describe('the floor', () => {
  it('shows each picker where they last checked an item, and where they go next', async () => {
    const [first, second] = [await shop.paidOrder([1, 1]), await shop.paidOrder([2])];
    const picker = await shop.staff('PICKER');
    const { body } = await app.start(picker, first.orderId, second.orderId);
    const trip = (body as PickerWork).pick!;
    const onFloor = async () =>
      (await overviewFor()).trips.find((candidate) => candidate.id === trip.id);

    expect(await onFloor()).toEqual({
      id: trip.id,
      pickerName: 'Staff',
      orderIds: [first.orderId, second.orderId],
      lineCount: 3,
      checkedCount: 0,
      nextShelf: trip.items[0]!.shelfCode,
      walk: trip.walk,
    });

    await app.resolve(picker, trip.items[0]!.id, trip.items[0]!.qty, 0);
    const moved = (await onFloor())!;
    expect(moved).toMatchObject({ checkedCount: 1, nextShelf: trip.items[1]!.shelfCode });
    // They set off from where the first item was, which is where they were headed before.
    expect(moved.walk.path[0]).toEqual(trip.walk.path[trip.walk.nextStop]);

    await app.findAll(picker);
    expect(await onFloor()).toMatchObject({ checkedCount: 3, nextShelf: null });
    await app.pack(picker, first.orderId);
    await app.pack(picker, second.orderId);
    expect(await onFloor()).toBeUndefined();
  });

  it('adds up the walking of trips finished in the last day', async () => {
    const before = (await overviewFor()).walking;
    const [first, second] = [await shop.paidOrder([1, 1]), await shop.paidOrder([1, 1])];
    const picker = await shop.staff('PICKER');
    await app.start(picker, first.orderId, second.orderId);
    // Not while the trip is still going on.
    expect((await overviewFor()).walking).toEqual(before);
    await app.findAll(picker);
    await app.pack(picker, first.orderId);
    await app.pack(picker, second.orderId);

    const [batch] = await api.db
      .select()
      .from(pickBatches)
      .where(eq(pickBatches.pickerId, picker.id));
    expect((await overviewFor()).walking).toEqual({
      tripCount: before.tripCount + 1,
      distance: before.distance + batch!.distance!,
      cartOrderDistance: before.cartOrderDistance + batch!.cartOrderDistance!,
      unbatchedDistance: before.unbatchedDistance + batch!.unbatchedDistance!,
    });

    await api.db
      .update(pickBatches)
      .set({ completedAt: new Date(Date.now() - 25 * 60 * 60 * 1000) })
      .where(eq(pickBatches.id, batch!.id));
    expect((await overviewFor()).walking).toEqual(before);
  });
});

describe('stock', () => {
  it('lists every product with its shelf and what is held for orders', async () => {
    const { productIds } = await shop.paidOrder([4], 10);
    const { products } = await stockFor();
    expect(products).toHaveLength(200);
    expect(products.map((item) => item.shelfCode)).toEqual(
      products.map((item) => item.shelfCode).sort(),
    );
    expect(products.find((item) => item.productId === productIds[0])).toMatchObject({
      onHand: 10,
      reserved: 4,
      isLow: true,
    });
  });

  it('raises an alert as soon as reserved units bring a product down to its level', async () => {
    const [product] = await shop.productsWithStock([20]);
    const match = eq(inventory.productId, product!.id);
    await api.db.update(inventory).set({ lowStockThreshold: 15 }).where(match);
    const isListed = async () =>
      (await overviewFor()).lowStock.some((item) => item.productId === product!.id);
    const order = async (qty: number) => {
      const [buyer] = await shop.customers(1);
      await shop.fillCarts([buyer!], [{ id: product!.id, qty }]);
      expect((await shop.checkout(buyer!, 20_000 * qty)).status).toBe(201);
    };

    await order(4);
    expect(await isListed()).toBe(false);
    await order(1);
    expect(await isListed()).toBe(true);
  });

  it('warns about the same products in both places, the emptiest first', async () => {
    const { lowStock } = await overviewFor();
    const { products } = await stockFor();
    const low = products.filter((item) => item.onHand - item.reserved <= item.threshold);
    expect(low.length).toBeGreaterThan(0);
    expect(products.filter((item) => item.isLow)).toEqual(low);
    expect(lowStock.map((item) => item.productId).sort()).toEqual(
      low.map((item) => item.productId).sort(),
    );
    const left = lowStock.map((item) => item.onHand - item.reserved);
    expect(left).toEqual([...left].sort((a, b) => a - b));
  });
});

it('never shows a manager anything of another store', async () => {
  await shop.paidOrder([1]);
  const picker = await shop.staff('PICKER');
  await app.start(picker, (await shop.paidOrder([1])).orderId);
  const store = await otherStore('Another store');
  const outsider = await shop.staff('MANAGER', store.id);
  const ref = { id: store.id, name: 'Another store' };
  expect(await overviewFor(outsider)).toEqual({
    store: ref,
    orders: [],
    orderCounts: { PAID: 0, PICKING: 0, PACKED: 0, OUT_FOR_DELIVERY: 0 },
    trips: [],
    rushHour: null,
    lowStock: [],
    recountCount: 0,
    walking: { tripCount: 0, distance: 0, cartOrderDistance: 0, unbatchedDistance: 0 },
  });
  expect(await stockFor(outsider)).toEqual({ store: ref, products: [] });
});
