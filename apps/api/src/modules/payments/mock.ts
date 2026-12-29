import { randomUUID } from 'node:crypto';
import type { ConfirmPayment } from '@darkstore/contracts';
import { z } from 'zod';
import {
  CURRENCY,
  InvalidSignatureError,
  type PaymentEvent,
  type PaymentProvider,
  type WebhookMessage,
} from './provider';
import { isSignedWith, sign } from './signature';

const SIGNATURE_HEADER = 'x-mock-signature';

const messageSchema = z.object({
  id: z.string(),
  type: z.enum(['captured', 'failed']),
  providerOrderId: z.string(),
  providerPaymentId: z.string(),
  amountPaise: z.int(),
  currency: z.string(),
});

export interface MockProvider extends PaymentProvider {
  /** Plays the gateway: what it would send us, and what it would hand the browser. */
  pay(
    providerOrderId: string,
    outcome: 'success' | 'failure',
  ): {
    webhook: { body: Buffer; headers: Record<string, string> };
    proof: ConfirmPayment | null;
  };
}

/**
 * A stand-in gateway for local work, demos and tests. It keeps no state: the
 * amount is part of the order ID. Its messages are signed and checked like real
 * ones, so they exercise the same code.
 */
export function createMockProvider(secret: string): MockProvider {
  const amountOf = (providerOrderId: string) => Number(providerOrderId.split('_')[2]);
  const proofText = (orderId: string, paymentId: string) => `${orderId}|${paymentId}`;

  return {
    name: 'MOCK',

    createOrder: ({ paymentId, amountPaise }) =>
      Promise.resolve(`mock_order_${amountPaise}_${paymentId}`),

    confirm(providerOrderId, { providerPaymentId, signature }): Promise<PaymentEvent> {
      if (!isSignedWith(secret, proofText(providerOrderId, providerPaymentId), signature)) {
        return Promise.reject(new InvalidSignatureError());
      }
      return Promise.resolve({
        type: 'captured',
        providerOrderId,
        providerPaymentId,
        amountPaise: amountOf(providerOrderId),
        currency: CURRENCY,
      });
    },

    readWebhook(rawBody, headers): WebhookMessage {
      if (!isSignedWith(secret, rawBody, headers[SIGNATURE_HEADER])) {
        throw new InvalidSignatureError();
      }
      const { id, ...event } = messageSchema.parse(JSON.parse(rawBody.toString('utf8')));
      return { eventId: id, name: `payment.${event.type}`, event };
    },

    refund: ({ refundId }) =>
      Promise.resolve({ providerRefundId: `mock_refund_${refundId}`, status: 'PROCESSED' }),

    fetchRefund: ({ providerRefundId }) =>
      Promise.resolve({ providerRefundId, status: 'PROCESSED' }),

    pay(providerOrderId, outcome) {
      const providerPaymentId = `mock_payment_${randomUUID()}`;
      const message: z.infer<typeof messageSchema> = {
        id: `mock_event_${randomUUID()}`,
        type: outcome === 'success' ? 'captured' : 'failed',
        providerOrderId,
        providerPaymentId,
        amountPaise: amountOf(providerOrderId),
        currency: CURRENCY,
      };
      const body = Buffer.from(JSON.stringify(message));
      return {
        webhook: { body, headers: { [SIGNATURE_HEADER]: sign(secret, body) } },
        proof:
          outcome === 'success'
            ? {
                providerPaymentId,
                signature: sign(secret, proofText(providerOrderId, providerPaymentId)),
              }
            : null,
      };
    },
  };
}
