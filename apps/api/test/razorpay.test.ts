import { createServer, type IncomingMessage, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { InvalidSignatureError, type PaymentProvider } from '../src/modules/payments/provider';
import { createRazorpayProvider } from '../src/modules/payments/razorpay';
import { sign } from '../src/modules/payments/signature';

/*
 * Runs our client against a stand-in that follows Razorpay's published API
 * documentation. It checks our side of the contract; it is not proof that the
 * live service behaves the same way.
 */

const PAYMENT_ID = '6f1c1d0e-6a43-4a0b-9d6e-0d9a3a1f2b3c';
const REFUND_ID = '0b7f6a52-93b4-4c8e-8a51-5f0f5a3f7e11';
const KEY_SECRET = 'key-secret';
const WEBHOOK_SECRET = 'webhook-secret';

interface Recorded {
  method: string;
  url: string;
  headers: IncomingMessage['headers'];
  body: Record<string, unknown>;
}

let server: Server;
let razorpay: PaymentProvider;
let requests: Recorded[];
let orders: Map<string, { id: string; amount: number }>;
let paymentStatus: string;
let isDown: boolean;

function answer({ method, url, body }: Recorded): [number, unknown] {
  if (isDown) return [502, { error: { code: 'SERVER_ERROR' } }];
  if (method === 'POST' && url === '/v1/orders') {
    const receipt = body.receipt as string;
    if (orders.has(receipt)) {
      return [400, { error: { description: 'Duplicate request.' } }];
    }
    const order = { id: `order_${orders.size + 1}`, amount: body.amount as number };
    orders.set(receipt, order);
    return [200, { ...order, entity: 'order', receipt, status: 'created' }];
  }
  if (url.startsWith('/v1/orders?receipt=')) {
    const order = orders.get(decodeURIComponent(url.split('=')[1]!));
    return [200, { entity: 'collection', items: order ? [order] : [] }];
  }
  if (url === '/v1/payments/pay_1') {
    const payment = { id: 'pay_1', order_id: 'order_1', amount: 20_000, currency: 'INR' };
    return [200, { ...payment, status: paymentStatus }];
  }
  if (url.startsWith('/v1/payments/pay_1/refund')) {
    const status = method === 'POST' ? 'pending' : 'processed';
    return [200, { id: 'rfnd_1', status, notes: [] }];
  }
  return [404, {}];
}

beforeAll(async () => {
  server = createServer((req, res) => {
    let text = '';
    req.on('data', (chunk: Buffer) => (text += chunk.toString()));
    req.on('end', () => {
      const recorded: Recorded = {
        method: req.method!,
        url: req.url!,
        headers: req.headers,
        body: text ? (JSON.parse(text) as Record<string, unknown>) : {},
      };
      requests.push(recorded);
      const [status, body] = answer(recorded);
      res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(body));
    });
  });
  await new Promise<void>((resolve) => server.listen(0, resolve));
  razorpay = createRazorpayProvider({
    keyId: 'rzp_test_key',
    keySecret: KEY_SECRET,
    webhookSecret: WEBHOOK_SECRET,
    baseUrl: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
  });
});
beforeEach(() => {
  requests = [];
  orders = new Map();
  paymentStatus = 'captured';
  isDown = false;
});
afterAll(() => new Promise((resolve) => server.close(resolve)));

describe('Razorpay client', () => {
  it('creates an order for the right amount', async () => {
    expect(await razorpay.createOrder({ paymentId: PAYMENT_ID, amountPaise: 20_000 })).toBe(
      'order_1',
    );
    expect(requests[0]).toMatchObject({
      method: 'POST',
      body: { amount: 20_000, currency: 'INR', receipt: PAYMENT_ID },
      headers: {
        authorization: `Basic ${Buffer.from(`rzp_test_key:${KEY_SECRET}`).toString('base64')}`,
      },
    });
    // Razorpay's documented limit for a receipt.
    expect(PAYMENT_ID.length).toBeLessThanOrEqual(40);
  });

  it('finds the order again when an earlier reply was lost', async () => {
    const input = { paymentId: PAYMENT_ID, amountPaise: 20_000 };
    const first = await razorpay.createOrder(input);
    expect(await razorpay.createOrder(input)).toBe(first);
    expect(orders.size).toBe(1);
  });

  it('reports an outage instead of hiding it', async () => {
    isDown = true;
    await expect(
      razorpay.createOrder({ paymentId: PAYMENT_ID, amountPaise: 20_000 }),
    ).rejects.toThrow('502');
  });

  it('checks the browser proof, then asks whether the money was captured', async () => {
    const proof = { providerPaymentId: 'pay_1', signature: sign(KEY_SECRET, 'order_1|pay_1') };
    expect(await razorpay.confirm('order_1', proof)).toEqual({
      type: 'captured',
      providerOrderId: 'order_1',
      providerPaymentId: 'pay_1',
      amountPaise: 20_000,
      currency: 'INR',
    });

    paymentStatus = 'authorized';
    expect(await razorpay.confirm('order_1', proof)).toEqual({ type: 'other' });

    requests = [];
    await expect(razorpay.confirm('order_2', proof)).rejects.toThrow(InvalidSignatureError);
    expect(requests).toEqual([]);
  });

  it('sends the refund ID as the idempotency key and in the notes', async () => {
    const input = { refundId: REFUND_ID, providerPaymentId: 'pay_1', amountPaise: 500 };
    expect(await razorpay.refund(input)).toEqual({ providerRefundId: 'rfnd_1', status: 'PENDING' });
    expect(requests[0]).toMatchObject({
      url: '/v1/payments/pay_1/refund',
      headers: { 'x-refund-idempotency': REFUND_ID },
      body: { amount: 500, notes: { refund_id: REFUND_ID } },
    });
    expect(
      await razorpay.fetchRefund({ providerRefundId: 'rfnd_1', providerPaymentId: 'pay_1' }),
    ).toEqual({ providerRefundId: 'rfnd_1', status: 'PROCESSED' });
  });
});

describe('Razorpay webhooks', () => {
  const read = (message: unknown, headers: Record<string, string> = {}) => {
    const body = Buffer.from(JSON.stringify(message));
    return razorpay.readWebhook(body, {
      'x-razorpay-event-id': 'evt_1',
      'x-razorpay-signature': sign(WEBHOOK_SECRET, body),
      ...headers,
    });
  };
  // Trimmed from the samples in Razorpay's documentation.
  const captured = {
    entity: 'event',
    event: 'payment.captured',
    payload: {
      payment: {
        entity: {
          id: 'pay_DESlfW9H8K9uqM',
          amount: 100,
          currency: 'INR',
          status: 'captured',
          order_id: 'order_DESlLckIVRkHWj',
          notes: [],
        },
      },
    },
  };

  it('reads a captured payment', () => {
    expect(read(captured)).toEqual({
      eventId: 'evt_1',
      name: 'payment.captured',
      event: {
        type: 'captured',
        providerOrderId: 'order_DESlLckIVRkHWj',
        providerPaymentId: 'pay_DESlfW9H8K9uqM',
        amountPaise: 100,
        currency: 'INR',
      },
    });
  });

  it('reads refunds with and without our ID attached', () => {
    const refund = (notes: unknown) => ({
      event: 'refund.processed',
      payload: { refund: { entity: { id: 'rfnd_1', status: 'processed', notes } } },
    });
    expect(read(refund({ refund_id: REFUND_ID })).event).toEqual({
      type: 'refund',
      status: 'PROCESSED',
      providerRefundId: 'rfnd_1',
      refundId: REFUND_ID,
    });
    expect(read(refund([])).event).toMatchObject({ refundId: undefined });
  });

  it('accepts events it does not know, so Razorpay does not switch the webhook off', () => {
    expect(read({ event: 'settlement.processed', payload: { odd: 1 } }).event).toEqual({
      type: 'other',
    });
  });

  it('refuses a wrong signature, or a message with no event ID', () => {
    expect(() => read(captured, { 'x-razorpay-signature': 'f'.repeat(64) })).toThrow(
      InvalidSignatureError,
    );
    const body = Buffer.from(JSON.stringify(captured));
    expect(() =>
      razorpay.readWebhook(body, { 'x-razorpay-signature': sign(WEBHOOK_SECRET, body) }),
    ).toThrow(InvalidSignatureError);
  });
});
