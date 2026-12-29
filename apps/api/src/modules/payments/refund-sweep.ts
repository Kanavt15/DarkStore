import { payments, refunds, type Database } from '@darkstore/db';
import { and, eq, inArray, lte, sql } from 'drizzle-orm';
import type { Logger } from 'pino';
import { applyPaymentEvent } from './apply-event';
import type { PaymentProviders } from './provider';

const BATCH = 10;

/**
 * Sends refunds that are owed. Taking a refund pushes its next attempt into the
 * future, which both keeps other workers off it and spaces out retries: 30
 * seconds, then 1 minute, 2, 4 and so on, up to an hour.
 */
export async function sendDueRefunds(deps: {
  db: Database;
  providers: PaymentProviders;
  logger: Logger;
}): Promise<number> {
  const { db, providers, logger } = deps;
  const due = db
    .select({ id: refunds.id })
    .from(refunds)
    .where(and(eq(refunds.status, 'PENDING'), lte(refunds.nextAttemptAt, sql`now()`)))
    .orderBy(refunds.nextAttemptAt)
    .limit(BATCH)
    .for('update', { skipLocked: true });
  const taken = await db
    .update(refunds)
    .set({
      attempts: sql`${refunds.attempts} + 1`,
      nextAttemptAt: sql`now() + least(3600, 30 * power(2, least(${refunds.attempts}, 10))) * interval '1 second'`,
    })
    .where(inArray(refunds.id, due))
    .returning();

  for (const refund of taken) {
    const [payment] = await db.select().from(payments).where(eq(payments.id, refund.paymentId));
    if (!payment?.providerPaymentId) {
      throw new Error(`Refund ${refund.id} is for a payment that was never captured`);
    }
    const { provider, providerPaymentId } = payment;
    try {
      const gateway = providers.get(provider);
      const result = refund.providerRefundId
        ? await gateway.fetchRefund({
            providerRefundId: refund.providerRefundId,
            providerPaymentId,
          })
        : await gateway.refund({
            refundId: refund.id,
            providerPaymentId,
            amountPaise: refund.amountPaise,
          });
      await db.transaction((tx) =>
        applyPaymentEvent(tx, provider, { type: 'refund', refundId: refund.id, ...result }),
      );
      if (result.status === 'FAILED') {
        logger.error({ refundId: refund.id }, 'The provider refused a refund; it needs attention');
      }
    } catch (error) {
      logger.warn({ err: error, refundId: refund.id }, 'Refund attempt failed; will retry');
    }
  }
  return taken.length;
}
