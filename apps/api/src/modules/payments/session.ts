import { setTimeout as sleep } from 'node:timers/promises';
import type { PaymentSession } from '@darkstore/contracts';
import { orders, payments, type Database } from '@darkstore/db';
import { and, eq, isNull, lt, or } from 'drizzle-orm';
import type { Logger } from 'pino';
import { HttpError } from '../../platform/errors';
import { CURRENCY, type PaymentProviders } from './provider';

/** Longer than any provider call is allowed to take. */
const LEASE_MS = 20_000;
const POLL_MS = 100;

/**
 * Returns what the browser needs to pay, creating the provider's order first if
 * there is none. This runs after checkout has committed, so a slow provider
 * never holds up stock locks. A lease lets one request create the provider
 * order while the others wait for its result.
 */
export async function openPaymentSession(
  deps: { db: Database; providers: PaymentProviders; logger: Logger },
  orderId: string,
): Promise<PaymentSession> {
  const { db, providers, logger } = deps;
  const deadline = Date.now() + LEASE_MS;

  while (Date.now() < deadline) {
    const [row] = await db
      .select({ payment: payments, status: orders.status })
      .from(payments)
      .innerJoin(orders, eq(orders.id, payments.orderId))
      .where(eq(payments.orderId, orderId));
    if (!row) throw new Error(`Order ${orderId} has no payment`);
    const { payment, status } = row;

    if (payment.providerOrderId) {
      return {
        provider: payment.provider,
        providerOrderId: payment.providerOrderId,
        amountPaise: payment.amountPaise,
        currency: CURRENCY,
        keyId: providers.get(payment.provider).keyId,
      };
    }
    if (status !== 'PENDING_PAYMENT') {
      throw new HttpError(409, 'ORDER_NOT_PAYABLE', 'This order can no longer be paid for');
    }

    const now = new Date();
    const [claimed] = await db
      .update(payments)
      .set({ providerLeaseUntil: new Date(now.getTime() + LEASE_MS) })
      .where(
        and(
          eq(payments.id, payment.id),
          isNull(payments.providerOrderId),
          or(isNull(payments.providerLeaseUntil), lt(payments.providerLeaseUntil, now)),
        ),
      )
      .returning({ id: payments.id });
    if (!claimed) {
      await sleep(POLL_MS);
      continue;
    }

    try {
      const providerOrderId = await providers
        .get(payment.provider)
        .createOrder({ paymentId: payment.id, amountPaise: payment.amountPaise });
      await db
        .update(payments)
        .set({ providerOrderId, providerLeaseUntil: null })
        .where(and(eq(payments.id, payment.id), isNull(payments.providerOrderId)));
    } catch (error) {
      logger.error({ err: error, orderId }, 'Could not create the provider order');
      await db
        .update(payments)
        .set({ providerLeaseUntil: null })
        .where(eq(payments.id, payment.id));
      break;
    }
  }
  throw new HttpError(
    503,
    'PAYMENT_UNAVAILABLE',
    'Payment could not be started. Your items are still held, so try again.',
    { orderId },
  );
}
