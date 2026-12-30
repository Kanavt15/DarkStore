import type { OrderDetail, OrderStatus } from '@darkstore/contracts';
import { orderEvents, orderItems, orders, refunds, stockMovements, stores } from '@darkstore/db';
import { and, eq, sql } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { simulateDelivery } from '../src/modules/orders/delivery-sweep';
import { sendDueRefunds } from '../src/modules/payments/refund-sweep';
import { startTestApp, type TestApp } from './helpers';
import { pickerActions } from './picker-helpers';
import { expectStockToBalance, openShop, type Shop } from './shop-helpers';

let api: TestApp;
let shop: Shop;
let app: ReturnType<typeof pickerActions>;
let manager: Awaited<ReturnType<Shop['staff']>>;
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

const TIMES = { DISPATCH_AFTER_SECONDS: 20, DELIVER_AFTER_SECONDS: 40 };
const cancel = (who: { cookie: string }, orderId: string) =>
  shop.call('POST', `/api/orders/${orderId}/cancel`, { cookie: who.cookie });
const sweepRefunds = () =>
  sendDueRefunds({ db: api.db, providers: api.payments.providers, logger: api.logger });

/** Takes a new order through the picker's steps. `missing` units of each line are not found. */
async function orderIn(status: 'PICKING' | 'PACKED', qty = 3, missing = 0) {
  const order = await shop.paidOrder([qty]);
  const picker = await shop.staff('PICKER');
  await app.start(picker, order.orderId);
  const [item] = await api.db
    .select()
    .from(orderItems)
    .where(eq(orderItems.orderId, order.orderId));
  await app.resolve(picker, item!.id, qty - missing, missing);
  if (status === 'PACKED') await app.pack(picker, order.orderId);
  expect((await shop.getOrder(order.buyer, order.orderId)).status).toBe(status);
  return { ...order, picker, productId: order.productIds[0]! };
}

/** Pretends the order got its current status some time ago. */
const age = (orderId: string, seconds: number) =>
  api.db
    .update(orderEvents)
    .set({ createdAt: sql`now() - ${seconds} * interval '1 second'` })
    .where(eq(orderEvents.orderId, orderId));

describe('simulated delivery', () => {
  it('takes a packed order out and delivers it, each after its time', async () => {
    const { buyer, orderId } = await orderIn('PACKED');
    const statusAfter = async (seconds: number): Promise<OrderStatus> => {
      await age(orderId, seconds);
      await simulateDelivery(api.db, TIMES);
      return (await shop.getOrder(buyer, orderId)).status;
    };
    expect(await statusAfter(15)).toBe('PACKED');
    expect(await statusAfter(25)).toBe('OUT_FOR_DELIVERY');
    expect(await statusAfter(35)).toBe('OUT_FOR_DELIVERY');
    expect(await statusAfter(45)).toBe('DELIVERED');
    expect(await statusAfter(1000)).toBe('DELIVERED');

    const { events } = await shop.getOrder(buyer, orderId);
    expect(events.map((event) => event.status)).toEqual([
      'PENDING_PAYMENT',
      'PAID',
      'PICKING',
      'PACKED',
      'OUT_FOR_DELIVERY',
      'DELIVERED',
    ]);
    expect(events.map((event) => event.version)).toEqual([1, 2, 3, 4, 5, 6]);
  });

  it('moves each order one step when many workers run at once', async () => {
    const { buyer, orderId } = await orderIn('PACKED');
    await age(orderId, 1000);
    await Promise.all(Array.from({ length: 5 }, () => simulateDelivery(api.db, TIMES)));
    // Its new status has only just begun, so nobody may have moved it on again.
    expect(await shop.getOrder(buyer, orderId)).toMatchObject({
      status: 'OUT_FOR_DELIVERY',
      version: 5,
    });
  });
});

describe('cancelling', () => {
  it('is closed to the customer once picking starts, but not to the manager', async () => {
    const { buyer, orderId, productId, picker } = await orderIn('PICKING');
    expect((await cancel(buyer, orderId)).status).toBe(409);

    const response = await cancel(manager, orderId);
    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({
      status: 'CANCELLED',
      payment: { refundPendingPaise: 60_000 },
    });
    expect(await shop.stockOf(productId)).toEqual({ onHand: 10, reserved: 0 });

    // What the picker had found has to go back on its shelf.
    expect(await app.workOf(picker)).toMatchObject({
      pick: null,
      calledOff: [],
      putBacks: [{ orderId, bag: 1, items: [{ qty: 3 }] }],
    });
    await app.putBack(picker, orderId);
    expect(await app.workOf(picker)).toMatchObject({ calledOff: [], putBacks: [] });
  });

  it('puts a packed order back on the shelf', async () => {
    const { orderId, productId, picker } = await orderIn('PACKED');
    expect(await shop.stockOf(productId)).toEqual({ onHand: 7, reserved: 0 });
    expect((await cancel(manager, orderId)).status).toBe(200);
    // Someone has to do that, so it goes on the pickers' list.
    const { putBacks } = await app.workOf(picker);
    expect(putBacks.find((entry) => entry.orderId === orderId)).toMatchObject({
      bag: 1,
      items: [{ qty: 3 }],
    });
    expect(await shop.stockOf(productId)).toEqual({ onHand: 10, reserved: 0 });
    const returned = await api.db
      .select()
      .from(stockMovements)
      .where(
        and(eq(stockMovements.orderId, orderId), eq(stockMovements.reason, 'RETURN_TO_SHELF')),
      );
    expect(returned).toMatchObject([{ deltaOnHand: 3, deltaReserved: 0 }]);
  });

  it.each([
    ['still being sent', false],
    ['already paid back', true],
  ])('never refunds a missing item twice, when its refund is %s', async (_, isSent) => {
    const { buyer, orderId, productId } = await orderIn('PACKED', 3, 1);
    if (isSent) await sweepRefunds();
    await cancel(manager, orderId);
    // Only what was really packed goes back: 10, minus 1 that was never there.
    expect(await shop.stockOf(productId)).toEqual({ onHand: 9, reserved: 0 });

    await sweepRefunds();
    const order: OrderDetail = await shop.getOrder(buyer, orderId);
    expect(order.status).toBe('REFUNDED');
    expect(order.payment).toMatchObject({
      refundedPaise: order.totalPaise,
      refundPendingPaise: 0,
    });
    const sent = await api.db
      .select({ amount: refunds.amountPaise })
      .from(refunds)
      .where(sql`${refunds.dedupeKey} LIKE ${`order:${orderId}:%`}`);
    expect(sent.map(({ amount }) => amount).sort()).toEqual([20_000, 40_000]);
  });

  it('is closed to everyone once the order has left', async () => {
    const { orderId } = await orderIn('PACKED');
    await age(orderId, 1000);
    await simulateDelivery(api.db, TIMES);
    expect((await cancel(manager, orderId)).status).toBe(409);
  });

  it("does not reach another store's orders", async () => {
    const { orderId } = await shop.paidOrder([1]);
    const [other] = await api.db
      .insert(stores)
      .values({ name: 'Another store', layout: { rows: ['###', '#P#', '###'] } })
      .returning();
    expect((await cancel(await shop.staff('MANAGER', other!.id), orderId)).status).toBe(404);
    const [order] = await api.db.select().from(orders).where(eq(orders.id, orderId));
    expect(order!.status).toBe('PAID');
  });

  it('and packing at the same moment leave one consistent result', async () => {
    for (let round = 0; round < 6; round++) {
      const { orderId, picker, productId, buyer } = await orderIn('PICKING');
      const [packed, cancelled] = await Promise.all([
        shop.call('POST', `/api/picker/orders/${orderId}/pack`, { cookie: picker.cookie }),
        cancel(manager, orderId),
      ]);
      expect([packed.status, cancelled.status]).toEqual([200, 200]);
      expect((await shop.getOrder(buyer, orderId)).status).toBe('CANCELLED');
      expect(await shop.stockOf(productId)).toEqual({ onHand: 10, reserved: 0 });
    }
  });
});
