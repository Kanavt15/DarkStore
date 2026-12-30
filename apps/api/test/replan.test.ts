import type { ManagerOverview, PickerWork, PickTrip } from '@darkstore/contracts';
import { inventory, orderItems, pickBatches, shelves } from '@darkstore/db';
import { and, asc, eq, sql } from 'drizzle-orm';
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

const cancel = (orderId: string) =>
  shop.call('POST', `/api/orders/${orderId}/cancel`, { cookie: manager.cookie });
const shelfAt = async (code: string) => {
  const [shelf] = await api.db
    .select()
    .from(shelves)
    .where(and(eq(shelves.storeId, api.storeId), eq(shelves.code, code)));
  return shelf!;
};
const cellOf = async (code: string) => {
  const { accessX: x, accessY: y } = await shelfAt(code);
  return { x, y };
};

/** A paid order for one unit from each of these shelves. */
async function orderFrom(...codes: string[]) {
  const { orderId } = await shop.paidOrder(codes.map(() => 1));
  const items = await api.db
    .select()
    .from(orderItems)
    .where(eq(orderItems.orderId, orderId))
    .orderBy(asc(orderItems.position));
  for (const [index, { productId }] of items.entries()) {
    const { id } = await shelfAt(codes[index]!);
    await api.db.update(inventory).set({ shelfId: id }).where(eq(inventory.productId, productId));
  }
  return orderId;
}

async function startTrip(...orderIds: string[]) {
  const picker = await shop.staff('PICKER');
  const response = await app.start(picker, ...orderIds);
  expect(response.status).toBe(200);
  return { picker, trip: (response.body as PickerWork).pick! };
}
const tripOf = async (picker: Staff) => (await app.workOf(picker)).pick!;
const codesOf = (trip: PickTrip) => trip.items.map((item) => item.shelfCode);
/** As if the picker had set off that long ago. */
const setOffBefore = (tripId: string, seconds: number) =>
  api.db
    .update(pickBatches)
    .set({ createdAt: sql`now() - ${seconds} * interval '1 second'` })
    .where(eq(pickBatches.id, tripId));

describe('when an order leaves a trip', () => {
  it('goes straight to what is left, from where the picker is', async () => {
    const leaving = await orderFrom('A-01', 'J-10');
    const staying = await orderFrom('B-01', 'C-01', 'D-05');
    const { picker, trip } = await startTrip(leaving, staying);
    expect(trip.isReplanned).toBe(false);
    // After five seconds, at 1.4 cells a second, they are seven cells along the way. The
    // request takes a moment, too.
    expect(trip.walk.nextStop).toBeGreaterThan(10);
    const alongTheWay = trip.walk.path.slice(7, 10);
    await setOffBefore(trip.id, 5);
    expect((await cancel(leaving)).status).toBe(200);

    const after = await tripOf(picker);
    expect(after.isReplanned).toBe(true);
    expect(alongTheWay).toContainEqual(after.walk.path[0]);
    expect(after.walk.path.at(-1)).toEqual({ x: 3, y: 14 });
    expect(Math.abs(Date.parse(after.walk.since) - Date.now())).toBeLessThan(5_000);
    expect(codesOf(after).sort()).toEqual(['B-01', 'C-01', 'D-05']);
    // What was planned at the start stays on the books.
    expect(after).toMatchObject({
      distance: trip.distance,
      cartOrderDistance: trip.cartOrderDistance,
    });

    // The manager sees the picker on the same way.
    const overview = await shop.call('GET', '/api/manager/overview', { cookie: manager.cookie });
    const shown = (overview.body as ManagerOverview).trips.find(({ id }) => id === trip.id)!;
    expect(shown.walk).toEqual(after.walk);
    expect(shown).toMatchObject({ orderIds: [staying], nextShelf: codesOf(after)[0] });
  });

  it('starts from the last shelf that was checked, also if that was for the order', async () => {
    const leaving = await orderFrom('B-05');
    const staying = await orderFrom('A-05', 'D-05');
    const { picker, trip } = await startTrip(leaving, staying);
    const own = trip.items.find((item) => item.orderId === leaving)!;
    await app.resolve(picker, own.id, 1, 0);
    expect((await app.handBack(picker, leaving)).status).toBe(200);
    const after = await tripOf(picker);
    expect(after.walk.path[0]).toEqual(await cellOf('B-05'));

    // From then on the walk follows the items again.
    const [next] = after.items;
    await app.resolve(picker, next!.id, 1, 0);
    expect((await tripOf(picker)).walk.path[0]).toEqual(await cellOf(next!.shelfCode));
  });

  it('keeps what was checked, and puts the open items behind it', async () => {
    const leaving = await orderFrom('E-05');
    const staying = await orderFrom('A-05', 'D-05', 'H-05');
    const { picker, trip } = await startTrip(leaving, staying);
    const checked = trip.items.filter((item) => item.orderId === staying)[1]!;
    await app.resolve(picker, checked.id, 0, 1);
    await cancel(leaving);
    const after = await tripOf(picker);
    expect(after.items[0]).toMatchObject({ id: checked.id, isResolved: true, missingQty: 1 });
    expect(after.items.slice(1).every((item) => !item.isResolved)).toBe(true);
    expect(after.walk.path[0]).toEqual(await cellOf(checked.shelfCode));
  });

  it('keeps the checked items in the order they were walked past', async () => {
    const leaving = await orderFrom('J-05');
    const staying = await orderFrom('A-01', 'A-10', 'B-01', 'B-10', 'E-05');
    const { picker, trip } = await startTrip(leaving, staying);
    const checked = trip.items.filter((item) => item.orderId === staying).slice(0, 4);
    const codes = checked.map((item) => item.shelfCode);
    // Otherwise this would not tell the order of the walk from that of the shelves.
    expect(codes).not.toEqual(codes.toSorted());
    for (const { id } of checked) await app.resolve(picker, id, 1, 0);
    await cancel(leaving);
    expect(codesOf(await tripOf(picker)).slice(0, 4)).toEqual(codes);
  });

  it('only leads back when everything left was found already', async () => {
    const leaving = await orderFrom('J-05');
    const staying = await orderFrom('A-05');
    const { picker, trip } = await startTrip(leaving, staying);
    await app.resolve(picker, trip.items.find((item) => item.orderId === staying)!.id, 1, 0);
    await cancel(leaving);
    const { walk, items } = await tripOf(picker);
    expect(items).toHaveLength(1);
    expect(walk.path[0]).toEqual(await cellOf('A-05'));
    expect(walk.nextStop).toBe(walk.path.length - 1);
  });

  it('works out when two orders leave at the same moment', async () => {
    for (let round = 0; round < 4; round++) {
      const orderIds = [await orderFrom('C-01'), await orderFrom('G-10'), await orderFrom('A-01')];
      const { picker } = await startTrip(...orderIds);
      const answers = await Promise.all([cancel(orderIds[0]!), app.handBack(picker, orderIds[1]!)]);
      expect(answers.map(({ status }) => status)).toEqual([200, 200]);
      const after = await tripOf(picker);
      expect(codesOf(after)).toEqual(['A-01']);
      const [batch] = await api.db.select().from(pickBatches).where(eq(pickBatches.id, after.id));
      expect(batch!.route!.flatMap((stop) => stop.itemIds)).toEqual([after.items[0]!.id]);
    }
  });
});
