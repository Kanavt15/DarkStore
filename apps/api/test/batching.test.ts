import type { PickerWork } from '@darkstore/contracts';
import { inventory, orders, pickBatches, shelves, stores } from '@darkstore/db';
import { and, eq, inArray } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { startTestApp, type TestApp } from './helpers';
import { errorCode, pickerActions, type Staff } from './picker-helpers';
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
// Suggestions depend on everything that waits, so each test starts with an empty queue.
beforeEach(async () => {
  const waiting = await api.db
    .select({ id: orders.id })
    .from(orders)
    .where(eq(orders.status, 'PAID'));
  for (const { id } of waiting) expect((await cancel(id)).status).toBe(200);
});
afterEach(() => expectStockToBalance(api));
afterAll(async () => {
  await shop.close();
  await api.stop();
});

const cancel = (orderId: string) =>
  shop.call('POST', `/api/orders/${orderId}/cancel`, { cookie: manager.cookie });
const statusesOf = async (...ids: string[]) => {
  const rows = await api.db.select().from(orders).where(inArray(orders.id, ids));
  return ids.map((id) => rows.find((row) => row.id === id)!.status);
};
const batchOf = async (picker: Staff) => {
  const rows = await api.db.select().from(pickBatches).where(eq(pickBatches.pickerId, picker.id));
  expect(rows).toHaveLength(1);
  return rows[0]!;
};

/** Moves a product to a shelf, so that a test decides what the walk looks like. */
async function placeOn(code: string, productId: string) {
  const [shelf] = await api.db
    .select()
    .from(shelves)
    .where(and(eq(shelves.storeId, api.storeId), eq(shelves.code, code)));
  await api.db
    .update(inventory)
    .set({ shelfId: shelf!.id })
    .where(eq(inventory.productId, productId));
}

/** A paid order for one unit from each of these shelves, in this cart order. */
async function orderFrom(...codes: string[]) {
  const order = await shop.paidOrder(codes.map(() => 1));
  // Products reach the cart in catalogue order, which is what `position` keeps.
  const items = await api.db.query.orderItems.findMany({
    where: (item, { eq: is }) => is(item.orderId, order.orderId),
    orderBy: (item) => item.position,
  });
  for (const [index, { productId }] of items.entries()) await placeOn(codes[index]!, productId);
  return order;
}

async function startTrip(...orderIds: string[]) {
  const picker = await shop.staff('PICKER');
  const response = await app.start(picker, ...orderIds);
  expect(response.status).toBe(200);
  return { picker, trip: (response.body as PickerWork).pick! };
}

describe('the route', () => {
  it('leads past the shelves in walking order, and is measured against cart order', async () => {
    const { orderId } = await orderFrom('B-10', 'A-10', 'B-01', 'A-01');
    const { picker, trip } = await startTrip(orderId);

    // Up one side of the rack and down the other, which is not how shelves are numbered.
    const codes = trip.items.map((item) => item.shelfCode);
    if (codes[0] !== 'A-10') codes.reverse();
    expect(codes).toEqual(['A-10', 'A-01', 'B-01', 'B-10']);
    expect(trip.distance).toBeLessThan(trip.cartOrderDistance!);
    expect(trip.walk.path).toHaveLength(trip.distance! + 1);
    // The trip starts and ends at the packing station.
    expect(trip.walk.path[0]).toEqual({ x: 3, y: 14 });
    expect(trip.walk.path.at(-1)).toEqual({ x: 3, y: 14 });
    expect(await batchOf(picker)).toMatchObject({
      distance: trip.distance,
      cartOrderDistance: trip.cartOrderDistance,
      unbatchedDistance: trip.distance,
    });
  });

  it('shortens as items are answered for, in whatever order that happens', async () => {
    const { orderId } = await orderFrom('A-10', 'A-05', 'D-05');
    const { picker, trip } = await startTrip(orderId);
    const last = trip.items.at(-1)!;
    const before = Date.now();
    await app.resolve(picker, last.id, 1, 0);

    const { walk } = (await app.workOf(picker)).pick!;
    expect(walk.path.at(-1)).toEqual({ x: 3, y: 14 });
    const [shelf] = await api.db
      .select()
      .from(shelves)
      .where(and(eq(shelves.storeId, api.storeId), eq(shelves.code, last.shelfCode)));
    expect(walk.path[0]).toEqual({ x: shelf!.accessX, y: shelf!.accessY });
    expect(Math.abs(new Date(walk.since).getTime() - before)).toBeLessThan(5_000);

    await app.findAll(picker);
    const done = (await app.workOf(picker)).pick!;
    // Only the way back is left.
    expect(done.walk.nextStop).toBe(done.walk.path.length - 1);
  });

  it('still works for a trip that began before routes were planned', async () => {
    const { orderId } = await orderFrom('D-05', 'A-05', 'B-05');
    const { picker } = await startTrip(orderId);
    await api.db
      .update(pickBatches)
      .set({ route: null, distance: null, cartOrderDistance: null, unbatchedDistance: null })
      .where(eq(pickBatches.pickerId, picker.id));
    const { pick } = await app.workOf(picker);
    expect(pick!.items.map((item) => item.shelfCode)).toEqual(['A-05', 'B-05', 'D-05']);
    expect(pick).toMatchObject({ distance: null, cartOrderDistance: null });
  });
});

describe('batching', () => {
  it('suggests the oldest order with small ones that fit, and leaves large ones alone', async () => {
    const picker = await shop.staff('PICKER');
    expect((await app.workOf(picker)).suggested).toEqual([]);

    const first = await shop.paidOrder([2]);
    expect((await app.workOf(picker)).suggested).toEqual([first.orderId]);
    await shop.paidOrder([9]);
    const third = await shop.paidOrder([1, 1]);
    expect((await app.workOf(picker)).suggested).toEqual([first.orderId, third.orderId]);
  });

  it('picks several orders on one shorter walk and keeps them in separate bags', async () => {
    const first = await orderFrom('A-05', 'C-05');
    const second = await orderFrom('A-05', 'C-06');
    // Bags are numbered by age, whatever order the request lists them in.
    const { picker, trip } = await startTrip(second.orderId, first.orderId);

    expect(trip.orders).toMatchObject([
      { id: first.orderId, bag: 1 },
      { id: second.orderId, bag: 2 },
    ]);
    expect(trip.bagCount).toBe(2);
    expect(trip.items).toHaveLength(4);
    // The shelf both orders need is visited once, for both.
    const codes = trip.items.map((item) => item.shelfCode);
    expect(codes.lastIndexOf('A-05') - codes.indexOf('A-05')).toBe(1);
    const batch = await batchOf(picker);
    expect(batch.distance).toBeLessThan(batch.unbatchedDistance!);
    expect(await statusesOf(first.orderId, second.orderId)).toEqual(['PICKING', 'PICKING']);
  });

  it('finishes bag by bag, and the trip ends with the last one', async () => {
    const orderIds = [];
    for (const quantities of [[1, 2], [3], [1]]) {
      orderIds.push((await shop.paidOrder(quantities)).orderId);
    }
    const [first, second, third] = orderIds as [string, string, string];
    const { picker } = await startTrip(...orderIds);

    // One bag can be complete while others are not.
    await app.findAll(picker, second);
    expect(errorCode(await app.pack(picker, first))).toBe('ITEMS_LEFT');
    expect((await app.pack(picker, second)).status).toBe(200);
    const { pick, calledOff } = await app.workOf(picker);
    expect(pick!.orders.map((order) => order.bag)).toEqual([1, 3]);
    expect(pick!.bagCount).toBe(3);
    expect(calledOff).toEqual([]);

    await app.findAll(picker);
    await app.pack(picker, first);
    expect((await batchOf(picker)).status).toBe('ACTIVE');
    const answer = await app.pack(picker, third);
    expect((answer.body as PickerWork).pick).toBeNull();
    expect((await batchOf(picker)).status).toBe('COMPLETED');
    expect(await statusesOf(...orderIds)).toEqual(['PACKED', 'PACKED', 'PACKED']);
  });

  it('goes on without an order that is called off, and says whose bag to empty', async () => {
    const first = await shop.paidOrder([1]);
    const second = await shop.paidOrder([2, 1]);
    const { picker } = await startTrip(first.orderId, second.orderId);
    await app.findAll(picker, first.orderId);
    expect((await cancel(first.orderId)).status).toBe(200);

    const { pick, calledOff, putBacks } = await app.workOf(picker);
    expect(calledOff).toEqual([]);
    expect(putBacks).toMatchObject([{ orderId: first.orderId, bag: 1, items: [{ qty: 1 }] }]);
    expect(pick!.orders).toMatchObject([{ id: second.orderId, bag: 2 }]);
    expect(pick!.items.map((item) => item.orderId)).toEqual([second.orderId, second.orderId]);
    // They are still standing where the called-off item was.
    expect(new Date(pick!.walk.since).getTime()).toBeGreaterThan(
      (await batchOf(picker)).createdAt.getTime(),
    );

    await app.findAll(picker);
    await app.pack(picker, second.orderId);
    // Something was packed, so the trip was not for nothing.
    expect((await batchOf(picker)).status).toBe('COMPLETED');
  });

  it('counts as completed when the last order is called off after others were packed', async () => {
    const [first, second] = [await shop.paidOrder([1]), await shop.paidOrder([1])];
    const { picker } = await startTrip(first.orderId, second.orderId);
    await app.findAll(picker, first.orderId);
    await app.pack(picker, first.orderId);
    await cancel(second.orderId);
    expect((await batchOf(picker)).status).toBe('COMPLETED');
  });

  it('counts as cancelled when every order on the trip is called off', async () => {
    const [first, second] = [await shop.paidOrder([1]), await shop.paidOrder([1])];
    const { picker } = await startTrip(first.orderId, second.orderId);
    await Promise.all([cancel(first.orderId), cancel(second.orderId)]);
    expect((await batchOf(picker)).status).toBe('CANCELLED');
    const work = await app.workOf(picker);
    expect(work.pick).toBeNull();
    expect(work.calledOff.map((order) => order.bag)).toEqual([1, 2]);
  });
});

describe('starting a trip', () => {
  it('refuses more than a picker can carry', async () => {
    const small = [];
    for (let i = 0; i < 4; i++) small.push((await shop.paidOrder([1])).orderId);
    const large = (await shop.paidOrder([7])).orderId;
    const picker = await shop.staff('PICKER');
    for (const orderIds of [small, [small[0]!, large]]) {
      const response = await app.start(picker, ...orderIds);
      expect(response.status).toBe(400);
      expect(errorCode(response)).toBe('TRIP_TOO_BIG');
    }
    // On its own, any order is fine.
    expect((await app.start(picker, large)).status).toBe(200);
  });

  it('refuses a list that is empty, repeats an order, or holds no IDs', async () => {
    const { orderId } = await shop.paidOrder([1]);
    const picker = await shop.staff('PICKER');
    for (const ids of [[], [orderId, orderId], [orderId, orderId.toUpperCase()], ['first']]) {
      expect((await app.start(picker, ...ids)).status).toBe(400);
    }
    expect(await statusesOf(orderId)).toEqual(['PAID']);
  });

  it('takes nothing if any of the orders belongs to another store', async () => {
    const { orderId } = await shop.paidOrder([1]);
    const [other] = await api.db
      .insert(stores)
      .values({ name: 'Another store', layout: { rows: ['###', '#P#', '###'] } })
      .returning();
    const outsider = await shop.staff('PICKER', other!.id);
    expect((await app.start(outsider, orderId)).status).toBe(404);

    const { orderId: foreign } = await shop.paidOrder([1]);
    await api.db.update(orders).set({ storeId: other!.id }).where(eq(orders.id, foreign));
    const picker = await shop.staff('PICKER');
    expect((await app.start(picker, orderId, foreign)).status).toBe(404);
    expect(await statusesOf(orderId, foreign)).toEqual(['PAID', 'PAID']);
    await api.db.update(orders).set({ storeId: api.storeId }).where(eq(orders.id, foreign));
  });

  it('goes ahead with what is left when an order was taken or cancelled meanwhile', async () => {
    const orderIds = [];
    for (let i = 0; i < 3; i++) orderIds.push((await shop.paidOrder([1])).orderId);
    const [taken, cancelled, left] = orderIds as [string, string, string];
    await startTrip(taken);
    await cancel(cancelled);
    const { trip } = await startTrip(...orderIds);
    expect(trip.orders).toMatchObject([{ id: left, bag: 1 }]);

    const late = await shop.staff('PICKER');
    expect(errorCode(await app.start(late, ...orderIds))).toBe('ORDER_NOT_WAITING');
  });

  it('gives each order to one picker when many want overlapping trips at once', async () => {
    const orderIds: string[] = [];
    for (let i = 0; i < 6; i++) orderIds.push((await shop.paidOrder([1])).orderId);
    const pickers = await Promise.all(Array.from({ length: 8 }, () => shop.staff('PICKER')));
    const responses = await Promise.all(
      pickers.map((picker, index) => {
        const wanted = [0, 1, 2].map((offset) => orderIds[(index + offset * 2) % 6]!);
        return app.start(picker, ...(index % 2 ? wanted.reverse() : wanted));
      }),
    );

    // Nobody waits forever or fails for any other reason than being too late.
    const refused = responses.filter((response) => response.status !== 200);
    expect(refused.every((response) => errorCode(response) === 'ORDER_NOT_WAITING')).toBe(true);
    const trips = responses
      .filter((response) => response.status === 200)
      .map((response) => (response.body as PickerWork).pick!.orders.map((order) => order.id));
    expect(trips.flat().sort()).toEqual([...orderIds].sort());
    expect(await statusesOf(...orderIds)).toEqual(Array(6).fill('PICKING'));
  });

  it('can be repeated when the answer was lost, even after an order was called off', async () => {
    const [first, second] = [await shop.paidOrder([1]), await shop.paidOrder([1])];
    const { picker, trip } = await startTrip(first.orderId, second.orderId);
    const again = await app.start(picker, first.orderId, second.orderId);
    expect(again.status).toBe(200);
    expect((again.body as PickerWork).pick).toEqual(trip);
    await cancel(first.orderId);
    expect((await app.start(picker, first.orderId, second.orderId)).status).toBe(200);
    expect((await batchOf(picker)).id).toBe(trip.id);
  });
});
