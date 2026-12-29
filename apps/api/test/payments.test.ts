import { randomUUID } from 'node:crypto';
import type { OrderDetail } from '@darkstore/contracts';
import {
  orderEvents,
  orders,
  payments,
  refunds,
  reservations,
  stockMovements,
  webhookEvents,
} from '@darkstore/db';
import { eq, inArray } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { expireUnpaidOrders } from '../src/modules/orders/expiry-sweep';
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

const pay = (providerOrderId: string) => api.payments.mock.pay(providerOrderId, 'success').webhook;
const decline = (providerOrderId: string) =>
  api.payments.mock.pay(providerOrderId, 'failure').webhook;
const sweepRefunds = () =>
  sendDueRefunds({ db: api.db, providers: api.payments.providers, logger: api.logger });
const outcomeOf = (response: { body: unknown }) => (response.body as { outcome: string }).outcome;

/** Every row an event about this order could touch. */
async function snapshot(orderId: string, productId: string) {
  const [payment] = await api.db.select().from(payments).where(eq(payments.orderId, orderId));
  return {
    order: await api.db.select().from(orders).where(eq(orders.id, orderId)),
    payment,
    events: await api.db
      .select()
      .from(orderEvents)
      .where(eq(orderEvents.orderId, orderId))
      .orderBy(orderEvents.id),
    reservations: await api.db.select().from(reservations).where(eq(reservations.orderId, orderId)),
    refunds: await api.db.select().from(refunds).where(eq(refunds.paymentId, payment!.id)),
    movements: await api.db
      .select()
      .from(stockMovements)
      .where(eq(stockMovements.orderId, orderId))
      .orderBy(stockMovements.id),
    stock: await shop.stockOf(productId),
  };
}

describe('webhooks', () => {
  it('mark an order paid and keep its stock', async () => {
    const { buyer, orderId, providerOrderId, productId } = await shop.unpaidOrder(10, 3);
    const response = await shop.deliver(pay(providerOrderId));
    expect(response).toMatchObject({ status: 200, body: { outcome: 'APPLIED' } });

    const order = await shop.getOrder(buyer, orderId);
    expect(order.status).toBe('PAID');
    expect(order.events.map((event) => event.status)).toEqual(['PENDING_PAYMENT', 'PAID']);
    expect(order.payment.status).toBe('CAPTURED');
    expect(await shop.stockOf(productId)).toEqual({ onHand: 10, reserved: 3 });
  });

  it('change nothing when repeated', async () => {
    const { orderId, providerOrderId, productId } = await shop.unpaidOrder();
    const webhook = pay(providerOrderId);
    await shop.deliver(webhook);
    const before = await snapshot(orderId, productId);

    expect(outcomeOf(await shop.deliver(webhook))).toBe('DUPLICATE');
    expect(await snapshot(orderId, productId)).toEqual(before);
  });

  it('are applied once when copies arrive together', async () => {
    const { orderId, providerOrderId, productId } = await shop.unpaidOrder();
    const webhook = pay(providerOrderId);
    const responses = await Promise.all(Array.from({ length: 10 }, () => shop.deliver(webhook)));
    expect(responses.map(outcomeOf).sort()).toEqual([
      'APPLIED',
      ...Array<string>(9).fill('DUPLICATE'),
    ]);
    const after = await snapshot(orderId, productId);
    expect(after.events).toHaveLength(2);
    expect(after.stock.reserved).toBe(1);
  });

  it('change nothing when the same payment is reported under a new event ID', async () => {
    const { orderId, providerOrderId, productId } = await shop.unpaidOrder();
    const { mock } = api.payments;
    const { webhook } = mock.pay(providerOrderId, 'success');
    await shop.deliver(webhook);
    const before = await snapshot(orderId, productId);

    // A person pressing "resend" in the provider's dashboard produces a new event ID.
    const message = mock.readWebhook(webhook.body, webhook.headers);
    const { receiveWebhook } = await import('../src/modules/payments/apply-event');
    const outcome = await receiveWebhook(api, 'MOCK', { ...message, eventId: randomUUID() });
    expect(outcome).toBe('NO_CHANGE');
    expect(await snapshot(orderId, productId)).toEqual(before);
  });

  it('can arrive out of order', async () => {
    const { buyer, orderId, providerOrderId } = await shop.unpaidOrder();
    const declined = decline(providerOrderId);
    await shop.deliver(pay(providerOrderId));
    expect(outcomeOf(await shop.deliver(declined))).toBe('NO_CHANGE');
    expect(await shop.getOrder(buyer, orderId)).toMatchObject({
      status: 'PAID',
      payment: { status: 'CAPTURED' },
    });
  });

  it('let a customer succeed after a declined attempt', async () => {
    const { buyer, orderId, providerOrderId } = await shop.unpaidOrder();
    await shop.deliver(decline(providerOrderId));
    expect(await shop.getOrder(buyer, orderId)).toMatchObject({
      status: 'PENDING_PAYMENT',
      payment: { status: 'FAILED' },
    });
    await shop.deliver(pay(providerOrderId));
    expect((await shop.getOrder(buyer, orderId)).status).toBe('PAID');
  });

  it('are refused without a valid signature, and leave no trace', async () => {
    const { orderId, providerOrderId, productId } = await shop.unpaidOrder();
    const before = await snapshot(orderId, productId);
    const { body, headers } = pay(providerOrderId);
    const forged = [
      { body, headers: {} },
      { body, headers: { 'x-mock-signature': 'f'.repeat(64) } },
      // One changed byte: the amount.
      { body: Buffer.from(body.toString().replace('20000', '10000')), headers },
    ];
    for (const webhook of forged) {
      const response = await shop.deliver(
        webhook as { body: Buffer; headers: Record<string, string> },
      );
      expect(response.status).toBe(400);
      expect((response.body as ErrorBody).error.code).toBe('INVALID_SIGNATURE');
    }
    expect(await snapshot(orderId, productId)).toEqual(before);
  });

  it('do not pay an order when the amount is wrong or the order is unknown', async () => {
    const { buyer, orderId, providerOrderId } = await shop.unpaidOrder();
    await api.db.update(payments).set({ amountPaise: 999 }).where(eq(payments.orderId, orderId));
    expect(outcomeOf(await shop.deliver(pay(providerOrderId)))).toBe('MISMATCH');
    expect((await shop.getOrder(buyer, orderId)).status).toBe('PENDING_PAYMENT');
    expect(outcomeOf(await shop.deliver(pay('mock_order_100_unknown')))).toBe('UNMATCHED');
  });

  it('are kept with what they led to', async () => {
    const { providerOrderId } = await shop.unpaidOrder();
    const webhook = pay(providerOrderId);
    await shop.deliver(webhook);
    const { id } = JSON.parse(webhook.body.toString()) as { id: string };
    const rows = await api.db
      .select()
      .from(webhookEvents)
      .where(eq(webhookEvents.providerEventId, id));
    expect(rows).toMatchObject([{ type: 'payment.captured', outcome: 'APPLIED' }]);
  });
});

describe('payment confirmed by the browser', () => {
  const confirm = (cookie: string, orderId: string, proof: unknown) =>
    shop.call('POST', `/api/orders/${orderId}/payment/confirm`, { cookie, body: proof });

  it('works before, after and without the webhook', async () => {
    const { buyer, orderId, providerOrderId, productId } = await shop.unpaidOrder();
    const { proof, webhook } = api.payments.mock.pay(providerOrderId, 'success');
    expect((await confirm(buyer.cookie, orderId, proof)).status).toBe(204);
    const before = await snapshot(orderId, productId);
    expect(before.order[0]!.status).toBe('PAID');
    expect(outcomeOf(await shop.deliver(webhook))).toBe('NO_CHANGE');
    expect((await confirm(buyer.cookie, orderId, proof)).status).toBe(204);
    expect(await snapshot(orderId, productId)).toEqual(before);
  });

  it('refuses proof that is forged or belongs to another order', async () => {
    const cheap = await shop.unpaidOrder();
    const target = await shop.unpaidOrder();
    const { proof } = api.payments.mock.pay(cheap.providerOrderId, 'success');
    const forged = { ...proof, signature: 'f'.repeat(64) };
    for (const bad of [proof, forged]) {
      expect((await confirm(target.buyer.cookie, target.orderId, bad)).status).toBe(400);
    }
    expect((await shop.getOrder(target.buyer, target.orderId)).status).toBe('PENDING_PAYMENT');
  });
});

describe('expiry', () => {
  it('returns stock once the hold runs out, and not before', async () => {
    const { buyer, orderId, productId } = await shop.unpaidOrder(5, 2);
    await expireUnpaidOrders(api.db);
    expect((await shop.getOrder(buyer, orderId)).status).toBe('PENDING_PAYMENT');

    await shop.lapse(orderId);
    const counts = await Promise.all([
      expireUnpaidOrders(api.db),
      expireUnpaidOrders(api.db),
      expireUnpaidOrders(api.db),
    ]);
    expect(counts.reduce((a, b) => a + b)).toBe(1);
    expect((await shop.getOrder(buyer, orderId)).status).toBe('EXPIRED');
    expect(await shop.stockOf(productId)).toEqual({ onHand: 5, reserved: 0 });
  });

  it('never touches a paid order', async () => {
    const { buyer, orderId, providerOrderId } = await shop.unpaidOrder();
    await shop.deliver(pay(providerOrderId));
    await shop.lapse(orderId);
    await expireUnpaidOrders(api.db);
    expect((await shop.getOrder(buyer, orderId)).status).toBe('PAID');
  });

  it('refuses to start a payment for an expired order that has none', async () => {
    const { buyer, orderId } = await shop.unpaidOrder();
    await api.db
      .update(payments)
      .set({ providerOrderId: null })
      .where(eq(payments.orderId, orderId));
    await shop.lapse(orderId);
    await expireUnpaidOrders(api.db);
    const response = await shop.call('POST', `/api/orders/${orderId}/payment-session`, {
      cookie: buyer.cookie,
    });
    expect(response.status).toBe(409);
  });
});

describe('payment after the hold expired', () => {
  it('takes the stock again when it is still there', async () => {
    const { buyer, orderId, providerOrderId, productId } = await shop.unpaidOrder(5, 2);
    await shop.lapse(orderId);
    await expireUnpaidOrders(api.db);

    expect(outcomeOf(await shop.deliver(pay(providerOrderId)))).toBe('APPLIED');
    const order = await shop.getOrder(buyer, orderId);
    expect(order.events.map((event) => event.status)).toEqual([
      'PENDING_PAYMENT',
      'EXPIRED',
      'PAID',
    ]);
    expect(await shop.stockOf(productId)).toEqual({ onHand: 5, reserved: 2 });
  });

  it('refunds in full, once, when the stock is gone', async () => {
    const { buyer, orderId, providerOrderId, productId } = await shop.unpaidOrder(1);
    await shop.lapse(orderId);
    await expireUnpaidOrders(api.db);
    const [rival] = await shop.customers(1);
    await shop.fillCarts([rival!], [{ id: productId, qty: 1 }]);
    expect((await shop.checkout(rival!, 20_000)).status).toBe(201);

    const webhook = pay(providerOrderId);
    expect(outcomeOf(await shop.deliver(webhook))).toBe('REFUND_REQUESTED');
    await shop.deliver(webhook);
    expect(await shop.getOrder(buyer, orderId)).toMatchObject({
      status: 'EXPIRED',
      payment: { status: 'CAPTURED', refundedPaise: 0, refundPendingPaise: 20_000 },
    });

    await Promise.all([sweepRefunds(), sweepRefunds(), sweepRefunds()]);
    expect(await shop.getOrder(buyer, orderId)).toMatchObject({
      status: 'REFUNDED',
      payment: { refundedPaise: 20_000, refundPendingPaise: 0 },
    });
    expect((await snapshot(orderId, productId)).refunds).toHaveLength(1);
  });

  it('is settled correctly when payment and expiry race', async () => {
    const placed = await Promise.all(Array.from({ length: 15 }, () => shop.unpaidOrder(1)));
    const ids = placed.map((order) => order.orderId);
    await shop.lapse(...ids);
    await Promise.all([
      ...placed.map((order) => shop.deliver(pay(order.providerOrderId))),
      expireUnpaidOrders(api.db),
      expireUnpaidOrders(api.db),
    ]);
    // Nobody else wants the stock, so whoever wins each race the customer gets the goods.
    const after = await api.db.select().from(orders).where(inArray(orders.id, ids));
    expect(after.map((order) => order.status)).toEqual(Array(15).fill('PAID'));
  }, 20_000);
});

describe('cancelling', () => {
  const cancel = (cookie: string, orderId: string) =>
    shop.call('POST', `/api/orders/${orderId}/cancel`, { cookie });

  it('releases an unpaid order without a refund', async () => {
    const { buyer, orderId, productId } = await shop.unpaidOrder(5, 2);
    const response = await cancel(buyer.cookie, orderId);
    expect(response.body).toMatchObject({
      status: 'CANCELLED',
      payment: { refundPendingPaise: 0 },
    });
    expect((await shop.stockOf(productId)).reserved).toBe(0);
  });

  it('releases and refunds a paid order, however often it is asked', async () => {
    const { buyer, orderId, providerOrderId, productId } = await shop.unpaidOrder(5, 2);
    await shop.deliver(pay(providerOrderId));
    const responses = await Promise.all(
      Array.from({ length: 5 }, () => cancel(buyer.cookie, orderId)),
    );
    expect(responses.map((response) => response.status)).toEqual(Array(5).fill(200));
    expect((responses[0]!.body as OrderDetail).payment.refundPendingPaise).toBe(40_000);
    expect((await shop.stockOf(productId)).reserved).toBe(0);

    await sweepRefunds();
    const after = await snapshot(orderId, productId);
    expect(after.refunds).toHaveLength(1);
    expect(after.order[0]!.status).toBe('REFUNDED');
  });

  it('refunds money that arrives after the order was cancelled', async () => {
    const { buyer, orderId, providerOrderId } = await shop.unpaidOrder();
    await cancel(buyer.cookie, orderId);
    expect(outcomeOf(await shop.deliver(pay(providerOrderId)))).toBe('REFUND_REQUESTED');
    await sweepRefunds();
    expect((await shop.getOrder(buyer, orderId)).status).toBe('REFUNDED');
  });

  it('is refused once a picker has started', async () => {
    const { buyer, orderId } = await shop.unpaidOrder();
    await api.db.update(orders).set({ status: 'PICKING' }).where(eq(orders.id, orderId));
    expect((await cancel(buyer.cookie, orderId)).status).toBe(409);
    await api.db.update(orders).set({ status: 'PENDING_PAYMENT' }).where(eq(orders.id, orderId));
  });
});

describe('sending refunds', () => {
  it('retries with the same refund ID after the provider fails', async () => {
    const { buyer, orderId, providerOrderId } = await shop.unpaidOrder();
    await shop.deliver(pay(providerOrderId));
    await shop.call('POST', `/api/orders/${orderId}/cancel`, { cookie: buyer.cookie });

    const refund = vi.spyOn(api.payments.providers.active, 'refund');
    refund.mockRejectedValueOnce(new Error('timed out'));
    try {
      expect(await sweepRefunds()).toBe(1);
      expect((await shop.getOrder(buyer, orderId)).status).toBe('CANCELLED');
      // Backing off: the next sweep leaves it alone until its time comes.
      expect(await sweepRefunds()).toBe(0);

      await api.db.update(refunds).set({ nextAttemptAt: new Date(Date.now() - 1000) });
      expect(await sweepRefunds()).toBe(1);
      expect((await shop.getOrder(buyer, orderId)).status).toBe('REFUNDED');
      expect(refund).toHaveBeenCalledTimes(2);
      expect(refund.mock.calls[0]).toEqual(refund.mock.calls[1]);
    } finally {
      refund.mockRestore();
    }
  });
});
