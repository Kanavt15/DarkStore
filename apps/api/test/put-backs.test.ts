import { inventory, outbox, putBacks, stores } from '@darkstore/db';
import { and, eq } from 'drizzle-orm';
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
beforeEach(() => api.db.delete(putBacks));
afterEach(() => expectStockToBalance(api));
afterAll(async () => {
  await shop.close();
  await api.stop();
});

const cancel = async (orderId: string) => {
  const response = await shop.call('POST', `/api/orders/${orderId}/cancel`, {
    cookie: manager.cookie,
  });
  expect(response.status).toBe(200);
};
const listFor = async (picker: Staff) => (await app.workOf(picker)).putBacks;

/** A cancelled order of which the first `foundCount` items were in the bag. */
async function cancelledOrder(quantities: number[], foundCount = quantities.length) {
  const order = await shop.paidOrder(quantities);
  const picker = await shop.staff('PICKER');
  await app.start(picker, order.orderId);
  const { items } = (await app.workOf(picker)).pick!;
  const found = items.slice(0, foundCount);
  for (const item of found) await app.resolve(picker, item.id, item.qty, 0);
  await cancel(order.orderId);
  return { ...order, picker, found };
}

describe('items of a cancelled order', () => {
  it('are listed with their shelves for every picker of the store', async () => {
    const { orderId, picker, found } = await cancelledOrder([2, 1, 3], 2);
    const items = found
      .map(({ name, unit, shelfCode, qty }) => ({ name, unit, shelfCode, qty }))
      .sort((a, b) => (a.shelfCode < b.shelfCode ? -1 : 1));
    // Being told to put it back also tells the picker that it was cancelled.
    expect(await app.workOf(picker)).toMatchObject({ calledOff: [] });
    expect(await listFor(picker)).toEqual([{ orderId, bag: 1, items }]);
    expect(await listFor(await shop.staff('PICKER'))).toEqual([{ orderId, bag: null, items }]);
  });

  it('are not listed when none were in the bag', async () => {
    const { orderId, picker } = await cancelledOrder([1], 0);
    expect(await app.workOf(picker)).toMatchObject({
      putBacks: [],
      calledOff: [{ id: orderId, bag: 1 }],
    });
    // That is news until they start something else.
    await app.start(picker, (await shop.paidOrder([1])).orderId);
    expect((await app.workOf(picker)).calledOff).toEqual([]);

    // Nor when the picker found nothing, which cancels the order too.
    const empty = await shop.paidOrder([2]);
    const other = await shop.staff('PICKER');
    await app.start(other, empty.orderId);
    const [item] = (await app.workOf(other)).pick!.items;
    await app.resolve(other, item!.id, 0, 2);
    await app.pack(other, empty.orderId);
    expect(await app.workOf(other)).toMatchObject({ pick: null, putBacks: [], calledOff: [] });
    // Nobody could ever finish such an entry, and it would keep a place on the short list.
    expect(await api.db.select().from(putBacks)).toEqual([]);
  });

  it('leave the list once, however many pickers say they did it', async () => {
    const { orderId, picker, productIds } = await cancelledOrder([2]);
    const colleague = await shop.staff('PICKER');
    const before = await shop.stockOf(productIds[0]!);
    const answers = await Promise.all(
      [picker, colleague, picker, colleague].map((who) => app.putBack(who, orderId)),
    );
    expect(answers.map(({ status }) => status)).toEqual([200, 200, 200, 200]);
    expect(await listFor(picker)).toEqual([]);
    // They were on the books all along.
    expect(await shop.stockOf(productIds[0]!)).toEqual(before);
    const [row] = await api.db.select().from(putBacks);
    expect([picker.id, colleague.id]).toContain(row!.doneBy);
    const events = await api.db.select().from(outbox).where(eq(outbox.type, 'put_back.done'));
    expect(events).toHaveLength(1);
    // The bag is empty now, so there is nothing left to say about the order.
    expect((await app.workOf(picker)).calledOff).toEqual([]);
  });

  it("are nobody's business in another store", async () => {
    const { orderId } = await cancelledOrder([1]);
    const [other] = await api.db
      .insert(stores)
      .values({ name: 'Another store', layout: { rows: ['###', '#P#', '###'] } })
      .returning();
    const outsider = await shop.staff('PICKER', other!.id);
    expect(await listFor(outsider)).toEqual([]);
    expect(errorCode(await app.putBack(outsider, orderId))).toBe('PUT_BACK_NOT_FOUND');
    const [row] = await api.db.select().from(putBacks);
    expect(row!.doneAt).toBeNull();
  });

  it('go to the shelf where the product is now', async () => {
    const { picker, productIds } = await cancelledOrder([1]);
    const [shelf] = await api.db.query.shelves.findMany({
      where: (row, { and: both, eq: is }) =>
        both(is(row.storeId, api.storeId), is(row.code, 'J-10')),
    });
    await api.db
      .update(inventory)
      .set({ shelfId: shelf!.id })
      .where(and(eq(inventory.storeId, api.storeId), eq(inventory.productId, productIds[0]!)));
    expect(await listFor(picker)).toMatchObject([{ items: [{ shelfCode: 'J-10' }] }]);
  });
});
