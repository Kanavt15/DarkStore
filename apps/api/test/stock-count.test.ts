import { randomUUID } from 'node:crypto';
import type { ManagerOverview, StockCountResult, StockList } from '@darkstore/contracts';
import { inventory, stockCounts, stockMovements, stores } from '@darkstore/db';
import { and, eq } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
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
afterEach(() => expectStockToBalance(api));
afterAll(async () => {
  await shop.close();
  await api.stop();
});

const count = (productId: string, counted: number, id: string = randomUUID(), user = manager) =>
  shop.call('PUT', `/api/manager/counts/${id}`, {
    cookie: user.cookie,
    body: { productId, counted },
  });
/** Saves a count that must work, and says how many promised units are not there. */
async function save(productId: string, counted: number, id?: string): Promise<number> {
  const response = await count(productId, counted, id);
  expect(response.status).toBe(200);
  const { products, shortBy } = response.body as StockCountResult;
  expect(products.find((item) => item.productId === productId)!.recountSince).toBeNull();
  return shortBy;
}
const cancel = (orderId: string) =>
  shop.call('POST', `/api/orders/${orderId}/cancel`, { cookie: manager.cookie });
const needsRecount = async (productId: string) => {
  const response = await shop.call('GET', '/api/manager/stock', { cookie: manager.cookie });
  const { products } = response.body as StockList;
  return products.find((item) => item.productId === productId)!.recountSince !== null;
};
const recountCount = async () => {
  const response = await shop.call('GET', '/api/manager/overview', { cookie: manager.cookie });
  return (response.body as ManagerOverview).recountCount;
};
const corrections = async (productId: string) => {
  const rows = await api.db
    .select()
    .from(stockMovements)
    .where(and(eq(stockMovements.productId, productId), eq(stockMovements.actorId, manager.id)));
  return rows.map(({ reason, deltaOnHand }) => [reason, deltaOnHand]);
};
/** An order for one product, answered for but not packed. */
async function pickedOrder(found: number, missing: number, stock = 10) {
  const { orderId, productIds, buyer } = await shop.paidOrder([found + missing], stock);
  const picker = await shop.staff('PICKER');
  await app.start(picker, orderId);
  const [item] = (await app.workOf(picker)).pick!.items;
  await app.resolve(picker, item!.id, found, missing);
  return { orderId, picker, buyer, productId: productIds[0]! };
}

describe('a shelf that held less than the books say', () => {
  it('has to be counted, from when the order is packed until somebody does', async () => {
    const before = await recountCount();
    const { orderId, picker, productId } = await pickedOrder(2, 1);
    // Until then the picker may still find it.
    expect(await needsRecount(productId)).toBe(false);
    await app.pack(picker, orderId);
    expect(await needsRecount(productId)).toBe(true);
    expect(await recountCount()).toBe(before + 1);

    expect(await save(productId, 5)).toBe(0);
    expect(await shop.stockOf(productId)).toEqual({ onHand: 5, reserved: 0 });
    expect(await corrections(productId)).toEqual([['ADJUSTMENT', -2]]);
    expect(await recountCount()).toBe(before);
  });

  it('has to be counted, too, when the order is cancelled before it is packed', async () => {
    const picking = await pickedOrder(1, 1);
    await cancel(picking.orderId);
    expect(await needsRecount(picking.productId)).toBe(true);
    const handedBack = await pickedOrder(1, 1);
    await app.handBack(handedBack.picker, handedBack.orderId);
    expect(await needsRecount(handedBack.productId)).toBe(false);
    await cancel(handedBack.orderId);
    expect(await needsRecount(handedBack.productId)).toBe(true);
  });

  it('is not counted again for a miss from before the last count', async () => {
    const { orderId, picker, productId } = await pickedOrder(1, 1);
    await save(productId, 8);
    await app.pack(picker, orderId);
    expect(await needsRecount(productId)).toBe(false);
    expect(await shop.stockOf(productId)).toEqual({ onHand: 8, reserved: 0 });
  });

  it('stays unmarked when everything was there', async () => {
    const { orderId, picker, productId } = await pickedOrder(3, 0);
    await app.pack(picker, orderId);
    expect(await needsRecount(productId)).toBe(false);
  });
});

describe('a count', () => {
  it('that agrees with the books changes nothing but the date', async () => {
    const [product] = await shop.productsWithStock([6]);
    await save(product!.id, 6);
    expect(await corrections(product!.id)).toEqual([]);
    expect(await shop.stockOf(product!.id)).toEqual({ onHand: 6, reserved: 0 });
  });

  it('allows for what pickers have in their bags', async () => {
    // Ten on the books. Two are in a bag, one was not there, and three are really left.
    const { orderId, picker, productId } = await pickedOrder(2, 1);
    expect(await save(productId, 3)).toBe(0);
    expect(await shop.stockOf(productId)).toEqual({ onHand: 6, reserved: 3 });
    await app.handBack(picker, orderId);
    await save(productId, 3);
    expect(await shop.stockOf(productId)).toEqual({ onHand: 6, reserved: 3 });
    await app.start(picker, orderId);
    await app.pack(picker, orderId);
    // In the end the books say what was on the shelf.
    expect(await shop.stockOf(productId)).toEqual({ onHand: 3, reserved: 0 });
  });

  it('allows for bags that still have to be put back, and only until they are', async () => {
    const { orderId, picker, productId } = await pickedOrder(2, 1);
    await cancel(orderId);
    await save(productId, 7);
    expect(await shop.stockOf(productId)).toEqual({ onHand: 9, reserved: 0 });
    await app.putBack(picker, orderId);
    await save(productId, 9);
    expect(await shop.stockOf(productId)).toEqual({ onHand: 9, reserved: 0 });
    expect(await corrections(productId)).toEqual([['ADJUSTMENT', -1]]);

    // The same for an order that had been packed.
    const packed = await pickedOrder(4, 0);
    await app.pack(packed.picker, packed.orderId);
    await cancel(packed.orderId);
    await save(packed.productId, 6);
    expect(await shop.stockOf(packed.productId)).toEqual({ onHand: 10, reserved: 0 });
  });

  it('keeps promised units on the books, and says how many are not there', async () => {
    const { orderId, productIds, buyer } = await shop.paidOrder([5]);
    const productId = productIds[0]!;
    expect(await save(productId, 3)).toBe(2);
    expect(await shop.stockOf(productId)).toEqual({ onHand: 5, reserved: 5 });

    // The picker then finds that out, and the customer gets the money for them back.
    const picker = await shop.staff('PICKER');
    await app.start(picker, orderId);
    const [item] = (await app.workOf(picker)).pick!.items;
    await app.resolve(picker, item!.id, 3, 2);
    await app.pack(picker, orderId);
    expect(await shop.stockOf(productId)).toEqual({ onHand: 0, reserved: 0 });
    expect((await shop.getOrder(buyer, orderId)).payment.refundPendingPaise).toBe(40_000);
  });

  it('is saved once, however often it is sent and whatever was sold since', async () => {
    const [product] = await shop.productsWithStock([10]);
    const id = randomUUID();
    const answers = await Promise.all(Array.from({ length: 8 }, () => count(product!.id, 4, id)));
    expect(answers.every(({ status }) => status === 200)).toBe(true);
    expect(await corrections(product!.id)).toEqual([['ADJUSTMENT', -6]]);

    const [buyer] = await shop.customers(1);
    await shop.fillCarts([buyer!], [{ id: product!.id, qty: 3 }]);
    await shop.checkout(buyer!, 60_000);
    await save(product!.id, 4, id);
    expect(await shop.stockOf(product!.id)).toEqual({ onHand: 4, reserved: 3 });

    // Units that have left the store since do not come back.
    const { orderId, productIds } = await shop.paidOrder([3]);
    const sold = randomUUID();
    await save(productIds[0]!, 8, sold);
    const picker = await shop.staff('PICKER');
    await app.start(picker, orderId);
    const [item] = (await app.workOf(picker)).pick!.items;
    await app.resolve(picker, item!.id, 3, 0);
    await app.pack(picker, orderId);
    await save(productIds[0]!, 8, sold);
    expect(await shop.stockOf(productIds[0]!)).toEqual({ onHand: 5, reserved: 0 });

    // A short count gives the same answer again.
    const short = randomUUID();
    expect(await save(product!.id, 1, short)).toBe(2);
    expect(await save(product!.id, 1, short)).toBe(2);
  });

  it('cannot share its ID with another product', async () => {
    const [first, second] = await shop.productsWithStock([5, 5]);
    const id = randomUUID();
    await save(first!.id, 4, id);
    expect(errorCode(await count(second!.id, 1, id))).toBe('COUNT_ID_USED');
    expect(await shop.stockOf(second!.id)).toEqual({ onHand: 5, reserved: 0 });
  });

  it('cannot reach the shelves of another store', async () => {
    const [product] = await shop.productsWithStock([5]);
    const [other] = await api.db
      .insert(stores)
      .values({ name: 'Another store', layout: { rows: ['###', '#P#', '###'] } })
      .returning();
    const outsider = await shop.staff('MANAGER', other!.id);
    expect(errorCode(await count(product!.id, 0, randomUUID(), outsider))).toBe(
      'PRODUCT_NOT_FOUND',
    );
    expect(await shop.stockOf(product!.id)).toEqual({ onHand: 5, reserved: 0 });
  });

  it('needs a sensible number', async () => {
    const [product] = await shop.productsWithStock([5]);
    for (const counted of [-1, 1.5, 10_001, '4', null]) {
      expect((await count(product!.id, counted as number)).status).toBe(400);
    }
    expect((await count(product!.id, 1, 'today')).status).toBe(404);
    expect(
      await api.db.select().from(stockCounts).where(eq(stockCounts.productId, product!.id)),
    ).toEqual([]);
  });

  it('can be made while customers buy and pickers pack', async () => {
    const [product] = await shop.productsWithStock([40]);
    const { id } = product!;
    const buyers = await shop.customers(12);
    await shop.fillCarts(buyers, [{ id, qty: 1 }]);
    const results = await Promise.all([
      ...buyers.map((buyer) => shop.checkout(buyer, 20_000)),
      ...[30, 25, 20].map((counted) => count(id, counted)),
    ]);
    expect(results.map(({ status }) => status)).toEqual([
      ...Array<number>(12).fill(201),
      200,
      200,
      200,
    ]);
    const [row] = await api.db.select().from(inventory).where(eq(inventory.productId, id));
    expect(row!.reserved).toBe(12);
    expect([20, 25, 30]).toContain(row!.onHand);

    // Packing and counting at once: whichever comes first, the shelf count is what remains.
    for (let round = 0; round < 6; round++) {
      const { orderId, picker, productId } = await pickedOrder(2, 1);
      const [packed, counted] = await Promise.all([app.pack(picker, orderId), count(productId, 5)]);
      expect([packed.status, counted.status]).toEqual([200, 200]);
      expect(await shop.stockOf(productId)).toEqual({ onHand: 5, reserved: 0 });
    }
  });
});
