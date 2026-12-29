import type { OrderDetail, PickerWork } from '@darkstore/contracts';
import { orderEvents, orders, pickBatches, stockMovements, stores } from '@darkstore/db';
import { and, eq } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { sendDueRefunds } from '../src/modules/payments/refund-sweep';
import { startTestApp, type TestApp } from './helpers';
import { expectStockToBalance, openShop, type ErrorBody, type Shop } from './shop-helpers';

let api: TestApp;
let shop: Shop;
beforeAll(async () => {
  api = await startTestApp();
  shop = await openShop(api);
});
afterEach(() => expectStockToBalance(api));
afterAll(async () => {
  await shop.close();
  await api.stop();
});

type Staff = Awaited<ReturnType<Shop['staff']>>;
const errorCode = (response: { body: unknown }) => (response.body as ErrorBody).error.code;

const accept = (picker: Staff, orderId: string) =>
  shop.call('POST', `/api/picker/orders/${orderId}/accept`, { cookie: picker.cookie });
const pack = (picker: Staff, orderId: string) =>
  shop.call('POST', `/api/picker/orders/${orderId}/pack`, { cookie: picker.cookie });
const resolve = (picker: Staff, itemId: string, pickedQty: number, missingQty: number) =>
  shop.call('POST', `/api/picker/items/${itemId}/resolve`, {
    cookie: picker.cookie,
    body: { pickedQty, missingQty },
  });
const workOf = async (picker: Staff) => {
  const response = await shop.call('GET', '/api/picker/work', { cookie: picker.cookie });
  expect(response.status).toBe(200);
  return response.body as PickerWork;
};
const batchesOf = (picker: Staff) =>
  api.db.select().from(pickBatches).where(eq(pickBatches.pickerId, picker.id));
const statusOf = async (orderId: string) => {
  const [order] = await api.db.select().from(orders).where(eq(orders.id, orderId));
  return order!.status;
};

/** A picker on the way with a new order. `itemFor` finds the line of the nth product. */
async function startPick(quantities: number[]) {
  const order = await shop.paidOrder(quantities);
  const picker = await shop.staff('PICKER');
  const response = await accept(picker, order.orderId);
  expect(response.status).toBe(200);
  const rows = await api.db.query.orderItems.findMany({
    where: (item, { eq: is }) => is(item.orderId, order.orderId),
  });
  const itemFor = (index: number) =>
    rows.find((row) => row.productId === order.productIds[index])!.id;
  return { ...order, picker, itemFor, work: response.body as PickerWork };
}

describe('the queue', () => {
  it('lists paid orders only, oldest first, without personal details', async () => {
    const unpaid = await shop.unpaidOrder();
    const first = await shop.paidOrder([2, 1]);
    const second = await shop.paidOrder([1]);
    const work = await workOf(await shop.staff('PICKER'));

    const ids = work.waiting.map((order) => order.id);
    expect(ids).not.toContain(unpaid.orderId);
    expect(ids.indexOf(first.orderId)).toBeGreaterThanOrEqual(0);
    expect(ids.indexOf(first.orderId)).toBeLessThan(ids.indexOf(second.orderId));
    expect(work.waiting.find((order) => order.id === first.orderId)).toEqual({
      id: first.orderId,
      lineCount: 2,
      unitCount: 3,
      promisedAt: expect.any(String) as string,
    });
    expect(work).toMatchObject({ pick: null, cancelledOrderIds: [] });
  });

  it('is empty for a picker of another store, who cannot take the order either', async () => {
    const { orderId } = await shop.paidOrder([1]);
    const [other] = await api.db
      .insert(stores)
      .values({ name: 'Another store', layout: { rows: ['###', '#P#', '###'] } })
      .returning();
    const outsider = await shop.staff('PICKER', other!.id);
    expect((await workOf(outsider)).waiting).toEqual([]);
    expect((await accept(outsider, orderId)).status).toBe(404);
    expect(await statusOf(orderId)).toBe('PAID');
  });
});

describe('accepting', () => {
  it('gives the picker their items sorted by shelf', async () => {
    const { work, orderId, picker } = await startPick([2, 1, 3]);
    const codes = work.pick!.items.map((item) => item.shelfCode);
    expect(work.pick!.orders.map((order) => order.id)).toEqual([orderId]);
    expect(codes).toHaveLength(3);
    expect(codes).toEqual([...codes].sort());
    expect(work.pick!.items.every((item) => !item.isResolved)).toBe(true);
    expect(await statusOf(orderId)).toBe('PICKING');
    // The same after a reload.
    expect(await workOf(picker)).toEqual(work);
  });

  it('lets exactly one of many pickers have an order', async () => {
    const { orderId } = await shop.paidOrder([1]);
    const pickers = await Promise.all(Array.from({ length: 10 }, () => shop.staff('PICKER')));
    const responses = await Promise.all(pickers.map((picker) => accept(picker, orderId)));

    expect(responses.filter((response) => response.status === 200)).toHaveLength(1);
    const refused = responses.filter((response) => response.status !== 200);
    expect(refused.map(errorCode)).toEqual(Array(9).fill('ORDER_NOT_WAITING'));
    const batches = await Promise.all(pickers.map(batchesOf));
    expect(batches.flat()).toHaveLength(1);
  });

  it('lets a picker hold one order at a time, even when they ask for several at once', async () => {
    const waiting = await Promise.all(Array.from({ length: 5 }, () => shop.paidOrder([1])));
    const picker = await shop.staff('PICKER');
    const responses = await Promise.all(waiting.map(({ orderId }) => accept(picker, orderId)));

    expect(responses.filter((response) => response.status === 200)).toHaveLength(1);
    const statuses = await Promise.all(waiting.map(({ orderId }) => statusOf(orderId)));
    expect([...statuses].sort()).toEqual(['PAID', 'PAID', 'PAID', 'PAID', 'PICKING']);
    expect(await batchesOf(picker)).toHaveLength(1);
  });

  it('can be repeated when the answer was lost', async () => {
    const { picker, orderId, work } = await startPick([1]);
    const again = await accept(picker, orderId);
    expect(again.status).toBe(200);
    expect(again.body).toEqual(work);
    expect(await batchesOf(picker)).toHaveLength(1);
  });

  it('loses cleanly when the customer cancels at the same moment', async () => {
    const taken = await Promise.all(
      Array.from({ length: 6 }, async () => ({
        ...(await shop.paidOrder([1])),
        picker: await shop.staff('PICKER'),
      })),
    );
    for (const { buyer, orderId, picker } of taken) {
      const [accepted, cancelled] = await Promise.all([
        accept(picker, orderId),
        shop.call('POST', `/api/orders/${orderId}/cancel`, { cookie: buyer.cookie }),
      ]);
      expect([accepted.status, cancelled.status].sort()).toEqual([200, 409]);
      expect(await statusOf(orderId)).toBe(accepted.status === 200 ? 'PICKING' : 'CANCELLED');
    }
  });
});

describe('finding items', () => {
  it('can be corrected until the order is packed', async () => {
    const { picker, itemFor, orderId } = await startPick([3]);
    await resolve(picker, itemFor(0), 0, 3);
    const response = await resolve(picker, itemFor(0), 2, 1);
    expect((response.body as PickerWork).pick!.items).toMatchObject([
      { pickedQty: 2, missingQty: 1, isResolved: true },
    ]);

    expect((await pack(picker, orderId)).status).toBe(200);
    const late = await resolve(picker, itemFor(0), 3, 0);
    expect(late.status).toBe(409);
    expect(errorCode(late)).toBe('PICK_CLOSED');
  });

  it('must account for every unit', async () => {
    const { picker, itemFor } = await startPick([3]);
    for (const [found, missing] of [
      [1, 1],
      [3, 1],
      [0, 0],
      [4, -1],
      [1.5, 1.5],
    ] as const) {
      expect((await resolve(picker, itemFor(0), found, missing)).status).toBe(400);
    }
    expect((await workOf(picker)).pick!.items[0]).toMatchObject({ isResolved: false });
  });

  it("is refused on another picker's order", async () => {
    const { picker, itemFor, orderId } = await startPick([1]);
    const colleague = await shop.staff('PICKER');
    expect((await resolve(colleague, itemFor(0), 1, 0)).status).toBe(404);
    expect((await pack(colleague, orderId)).status).toBe(404);
    expect((await workOf(picker)).pick!.items[0]).toMatchObject({ isResolved: false });
  });
});

describe('packing', () => {
  it('waits until every item has an answer', async () => {
    const { picker, itemFor, orderId } = await startPick([1, 1]);
    await resolve(picker, itemFor(0), 1, 0);
    const response = await pack(picker, orderId);
    expect(response.status).toBe(409);
    expect(errorCode(response)).toBe('ITEMS_LEFT');
    expect(await statusOf(orderId)).toBe('PICKING');
  });

  it('takes the units off the books once, however often it is sent', async () => {
    const { picker, itemFor, orderId, productIds } = await startPick([4]);
    expect(await shop.stockOf(productIds[0]!)).toEqual({ onHand: 10, reserved: 4 });
    await resolve(picker, itemFor(0), 4, 0);
    // Nothing moves before the order is packed.
    expect(await shop.stockOf(productIds[0]!)).toEqual({ onHand: 10, reserved: 4 });

    const responses = await Promise.all(Array.from({ length: 5 }, () => pack(picker, orderId)));
    expect(responses.map((response) => response.status)).toEqual([200, 200, 200, 200, 200]);
    expect(await shop.stockOf(productIds[0]!)).toEqual({ onHand: 6, reserved: 0 });
    expect(await batchesOf(picker)).toMatchObject([{ status: 'COMPLETED' }]);
    const events = await api.db
      .select()
      .from(orderEvents)
      .where(and(eq(orderEvents.orderId, orderId), eq(orderEvents.toStatus, 'PACKED')));
    expect(events).toMatchObject([{ actorType: 'PICKER', actorId: picker.id }]);

    // The picker is free for the next order.
    const next = await shop.paidOrder([1]);
    expect((await accept(picker, next.orderId)).status).toBe(200);
  });

  it('refunds missing items and corrects the shelf count', async () => {
    const { picker, itemFor, orderId, productIds, buyer } = await startPick([3, 1]);
    await resolve(picker, itemFor(0), 1, 2);
    // The customer hears about it only once it is certain.
    expect((await shop.getOrder(buyer, orderId)).items.map((item) => item.missingQty)).toEqual([
      0, 0,
    ]);
    await resolve(picker, itemFor(1), 1, 0);
    await pack(picker, orderId);

    const order = await shop.getOrder(buyer, orderId);
    expect(order).toMatchObject({
      status: 'PACKED',
      payment: { refundedPaise: 0, refundPendingPaise: 40_000 },
    });
    expect(order.items.find((item) => item.productId === productIds[0])).toMatchObject({
      qty: 3,
      missingQty: 2,
    });
    expect(await shop.stockOf(productIds[0]!)).toEqual({ onHand: 7, reserved: 0 });
    const ledger = await api.db
      .select()
      .from(stockMovements)
      .where(
        and(eq(stockMovements.orderId, orderId), eq(stockMovements.productId, productIds[0]!)),
      );
    expect(ledger.map(({ reason, deltaOnHand }) => [reason, deltaOnHand])).toEqual([
      ['RESERVE', 0],
      ['PICK', -1],
      ['PICK_MISSING', -2],
    ]);

    await sendDueRefunds({ db: api.db, providers: api.payments.providers, logger: api.logger });
    expect(await shop.getOrder(buyer, orderId)).toMatchObject({
      status: 'PACKED',
      payment: { refundedPaise: 40_000, refundPendingPaise: 0 },
    });
  });

  it('cancels and fully refunds an order when nothing was found', async () => {
    const { picker, itemFor, orderId, buyer, productIds } = await startPick([2]);
    await resolve(picker, itemFor(0), 0, 2);
    const response = await pack(picker, orderId);
    // This trip was finished, not called off, so there is nothing to put back.
    expect(response.body).toMatchObject({ pick: null, cancelledOrderIds: [] });

    const order: OrderDetail = await shop.getOrder(buyer, orderId);
    expect(order).toMatchObject({
      status: 'CANCELLED',
      payment: { refundPendingPaise: order.totalPaise },
    });
    expect(await shop.stockOf(productIds[0]!)).toEqual({ onHand: 8, reserved: 0 });
    expect(await batchesOf(picker)).toMatchObject([{ status: 'COMPLETED' }]);
  });
});
