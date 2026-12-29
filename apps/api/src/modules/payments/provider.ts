import type { ConfirmPayment, PaymentProviderName } from '@darkstore/contracts';
import type { IncomingHttpHeaders } from 'node:http';

export const CURRENCY = 'INR';

/** What happened to a payment, in terms that do not depend on the provider. */
export type PaymentEvent =
  | {
      type: 'captured' | 'failed';
      providerOrderId: string;
      providerPaymentId: string;
      amountPaise: number;
      currency: string;
    }
  | {
      type: 'refund';
      status: RefundResult['status'];
      providerRefundId: string;
      /** Our refund's ID, which we attach when asking for the refund. */
      refundId: string | undefined;
    }
  /** Something this store does not act on. */
  | { type: 'other' };

export interface WebhookMessage {
  /** The provider's ID for this event, the same on every automatic retry. */
  eventId: string;
  name: string;
  event: PaymentEvent;
}

export interface RefundResult {
  providerRefundId: string;
  status: 'PENDING' | 'PROCESSED' | 'FAILED';
}

/** The signature did not match, so the message did not come from the provider. */
export class InvalidSignatureError extends Error {}

export interface PaymentProvider {
  readonly name: PaymentProviderName;
  /** Public key the browser needs, if any. */
  readonly keyId?: string;

  /** Safe to repeat: the same paymentId always gives the same provider order. */
  createOrder(input: { paymentId: string; amountPaise: number }): Promise<string>;

  /**
   * Checks the proof the browser brings back and returns the resulting event.
   * `providerOrderId` must come from our database, never from the browser.
   */
  confirm(providerOrderId: string, proof: ConfirmPayment): Promise<PaymentEvent>;

  /** Verifies the signature over the exact bytes received, then reads the message. */
  readWebhook(rawBody: Buffer, headers: IncomingHttpHeaders): WebhookMessage;

  /** Safe to repeat: the same refundId never pays the customer twice. */
  refund(input: {
    refundId: string;
    providerPaymentId: string;
    amountPaise: number;
  }): Promise<RefundResult>;

  fetchRefund(input: {
    providerRefundId: string;
    providerPaymentId: string;
  }): Promise<RefundResult>;
}

export interface PaymentProviders {
  /** Used for new orders. */
  active: PaymentProvider;
  /** Existing payments stay with the provider that took them. */
  get(name: PaymentProviderName): PaymentProvider;
}

export function paymentProviders(
  active: PaymentProvider,
  others: PaymentProvider[] = [],
): PaymentProviders {
  const byName = new Map([active, ...others].map((provider) => [provider.name, provider]));
  return {
    active,
    get(name) {
      const provider = byName.get(name);
      if (!provider) throw new Error(`Payment provider ${name} is not configured`);
      return provider;
    },
  };
}
