import { z } from 'zod';
import {
  CURRENCY,
  InvalidSignatureError,
  type PaymentEvent,
  type PaymentProvider,
  type RefundResult,
} from './provider';
import { isSignedWith } from './signature';

/*
 * Razorpay over its REST API. Behaviour that shaped this file, from their docs:
 * - An order's `receipt` must be unique; repeating one is refused with a 400.
 * - Refunds accept an X-Refund-Idempotency header. Orders have no equivalent.
 * - Webhooks may repeat, arrive in any order, and must be answered within 5 seconds.
 */

const TIMEOUT_MS = 8_000;

const paymentSchema = z.object({
  id: z.string(),
  order_id: z.string().nullable(),
  amount: z.int(),
  currency: z.string(),
  status: z.enum(['created', 'authorized', 'captured', 'refunded', 'failed']),
});
const refundSchema = z.object({
  id: z.string(),
  status: z.enum(['pending', 'processed', 'failed']),
  // An empty notes object arrives as an empty array.
  notes: z.union([z.record(z.string(), z.unknown()), z.array(z.unknown())]).optional(),
});
const orderSchema = z.object({ id: z.string(), amount: z.int() });
const eventNameSchema = z.object({ event: z.string() });
const paymentPayloadSchema = z.object({
  payload: z.object({ payment: z.object({ entity: paymentSchema }) }),
});
const refundPayloadSchema = z.object({
  payload: z.object({ refund: z.object({ entity: refundSchema }) }),
});

const REFUND_STATUS = { pending: 'PENDING', processed: 'PROCESSED', failed: 'FAILED' } as const;

const toRefundResult = (refund: z.infer<typeof refundSchema>): RefundResult => ({
  providerRefundId: refund.id,
  status: REFUND_STATUS[refund.status],
});

function toPaymentEvent(payment: z.infer<typeof paymentSchema>): PaymentEvent {
  const { id, order_id: orderId, amount, currency, status } = payment;
  if (!orderId || (status !== 'captured' && status !== 'failed')) return { type: 'other' };
  return {
    type: status,
    providerOrderId: orderId,
    providerPaymentId: id,
    amountPaise: amount,
    currency,
  };
}

class RazorpayError extends Error {
  constructor(
    readonly status: number,
    path: string,
  ) {
    super(`Razorpay answered ${status} for ${path}`);
  }
}

export function createRazorpayProvider(options: {
  keyId: string;
  keySecret: string;
  webhookSecret: string;
  baseUrl?: string;
}): PaymentProvider {
  const { keyId, keySecret, webhookSecret } = options;
  const baseUrl = options.baseUrl ?? 'https://api.razorpay.com';
  const authorization = `Basic ${Buffer.from(`${keyId}:${keySecret}`).toString('base64')}`;

  async function call<T>(
    path: string,
    schema: z.ZodType<T>,
    request?: { body: object; headers?: Record<string, string> },
  ): Promise<T> {
    const response = await fetch(`${baseUrl}/v1${path}`, {
      method: request ? 'POST' : 'GET',
      headers: { authorization, 'content-type': 'application/json', ...request?.headers },
      body: request && JSON.stringify(request.body),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!response.ok) throw new RazorpayError(response.status, path);
    return schema.parse(await response.json());
  }

  return {
    name: 'RAZORPAY',
    keyId,

    async createOrder({ paymentId, amountPaise }) {
      try {
        const body = { amount: amountPaise, currency: CURRENCY, receipt: paymentId };
        return (await call('/orders', orderSchema, { body })).id;
      } catch (error) {
        if (!(error instanceof RazorpayError && error.status === 400)) throw error;
        // An earlier attempt may have created the order without us hearing back.
        const existing = await call(
          `/orders?receipt=${encodeURIComponent(paymentId)}`,
          z.object({ items: z.array(orderSchema) }),
        );
        const match = existing.items.find((order) => order.amount === amountPaise);
        if (!match) throw error;
        return match.id;
      }
    },

    async confirm(providerOrderId, { providerPaymentId, signature }) {
      if (!isSignedWith(keySecret, `${providerOrderId}|${providerPaymentId}`, signature)) {
        throw new InvalidSignatureError();
      }
      // The signature proves the payment is real, not that the money was captured.
      const path = `/payments/${encodeURIComponent(providerPaymentId)}`;
      return toPaymentEvent(await call(path, paymentSchema));
    },

    readWebhook(rawBody, headers) {
      const eventId = headers['x-razorpay-event-id'];
      const isValid = isSignedWith(webhookSecret, rawBody, headers['x-razorpay-signature']);
      if (!isValid || typeof eventId !== 'string') throw new InvalidSignatureError();

      // Only events we act on are read closely. Refusing an unfamiliar one would make
      // Razorpay retry it for a day and then switch the webhook off.
      const message: unknown = JSON.parse(rawBody.toString('utf8'));
      const { event: name } = eventNameSchema.parse(message);
      if (name === 'payment.captured' || name === 'payment.failed') {
        const { payload } = paymentPayloadSchema.parse(message);
        return { eventId, name, event: toPaymentEvent(payload.payment.entity) };
      }
      if (name === 'refund.processed' || name === 'refund.failed') {
        const { entity } = refundPayloadSchema.parse(message).payload.refund;
        const notes = Array.isArray(entity.notes) ? undefined : entity.notes;
        const refundId = z.uuid().safeParse(notes?.refund_id).data;
        return { eventId, name, event: { type: 'refund', refundId, ...toRefundResult(entity) } };
      }
      return { eventId, name, event: { type: 'other' } };
    },

    async refund({ refundId, providerPaymentId, amountPaise }) {
      const refund = await call(`/payments/${providerPaymentId}/refund`, refundSchema, {
        // Retries must send an identical body along with the same key.
        body: { amount: amountPaise, speed: 'normal', notes: { refund_id: refundId } },
        headers: { 'X-Refund-Idempotency': refundId },
      });
      return toRefundResult(refund);
    },

    async fetchRefund({ providerPaymentId, providerRefundId }) {
      const path = `/payments/${providerPaymentId}/refunds/${providerRefundId}`;
      return toRefundResult(await call(path, refundSchema));
    },
  };
}
