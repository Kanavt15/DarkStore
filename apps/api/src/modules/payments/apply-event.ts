import { payments, refunds, webhookEvents, type Database, type Transaction } from '@darkstore/db';
import { and, eq, or, sql } from 'drizzle-orm';
import type { Logger } from 'pino';
import { commitReservations, reserveStock } from '../inventory/stock';
import { lockOrder, SYSTEM, transitionOrder, type LockedOrder } from '../orders/transitions';
import { CURRENCY, type PaymentEvent, type PaymentProvider, type WebhookMessage } from './provider';

export const DELIVERY_PROMISE_MS = 10 * 60 * 1000;

/** What an event led to. Stored with each webhook, to explain later what happened. */
export type Outcome =
  | 'APPLIED'
  /** Already in effect: a repeat, or an older event that arrived late. */
  | 'NO_CHANGE'
  /** Paid too late to have the goods, so the money goes back. */
  | 'REFUND_REQUESTED'
  /** Not about a payment this store knows. */
  | 'UNMATCHED'
  /** The amount or currency is not what was asked for. Needs a person. */
  | 'MISMATCH'
  | 'IGNORED';

type Payment = typeof payments.$inferSelect;
type PaymentUpdate = Extract<PaymentEvent, { type: 'captured' | 'failed' }>;
type RefundUpdate = Extract<PaymentEvent, { type: 'refund' }>;

async function lockPayment(tx: Transaction, orderId: string): Promise<Payment> {
  const [payment] = await tx
    .select()
    .from(payments)
    .where(eq(payments.orderId, orderId))
    .for('update');
  if (!payment) throw new Error(`Order ${orderId} has no payment`);
  return payment;
}

/** Records that money is owed back. A worker sends it; asking twice records it once. */
export async function requestFullRefund(
  tx: Transaction,
  payment: Payment,
  reason: string,
): Promise<void> {
  await tx
    .insert(refunds)
    .values({
      paymentId: payment.id,
      amountPaise: payment.amountPaise - payment.refundedPaise,
      reason,
      dedupeKey: `order:${payment.orderId}:full`,
    })
    .onConflictDoNothing({ target: refunds.dedupeKey });
}

async function settleCapturedOrder(
  tx: Transaction,
  order: LockedOrder,
  payment: Payment,
): Promise<Outcome> {
  const now = new Date();
  const paid = { paidAt: now, promisedAt: new Date(now.getTime() + DELIVERY_PROMISE_MS) };

  if (order.status === 'PENDING_PAYMENT') {
    await commitReservations(tx, order.id);
    await transitionOrder(tx, order, 'PAID', { actor: SYSTEM, set: paid });
    return 'APPLIED';
  }
  if (order.status === 'EXPIRED') {
    const shortages = await reserveStock(tx, order, 'COMMITTED');
    if (shortages.length === 0) {
      const reason = 'Paid late; stock was still available';
      await transitionOrder(tx, order, 'PAID', { actor: SYSTEM, reason, set: paid });
      return 'APPLIED';
    }
  }
  await requestFullRefund(tx, payment, `Payment arrived when the order was ${order.status}`);
  return 'REFUND_REQUESTED';
}

async function applyPayment(
  tx: Transaction,
  provider: PaymentProvider['name'],
  event: PaymentUpdate,
): Promise<Outcome> {
  const [match] = await tx
    .select({ orderId: payments.orderId })
    .from(payments)
    .where(
      and(eq(payments.provider, provider), eq(payments.providerOrderId, event.providerOrderId)),
    );
  if (!match) return 'UNMATCHED';

  const order = await lockOrder(tx, match.orderId);
  if (!order) throw new Error(`Order ${match.orderId} disappeared`);
  const payment = await lockPayment(tx, order.id);

  // Money received is final: neither a repeat nor a late failure changes it.
  if (payment.status === 'CAPTURED') {
    const isSecondPayment =
      event.type === 'captured' && event.providerPaymentId !== payment.providerPaymentId;
    return isSecondPayment ? 'MISMATCH' : 'NO_CHANGE';
  }
  if (event.type === 'failed') {
    if (payment.status === 'FAILED') return 'NO_CHANGE';
    await tx.update(payments).set({ status: 'FAILED' }).where(eq(payments.id, payment.id));
    return 'APPLIED';
  }
  if (event.amountPaise !== payment.amountPaise || event.currency !== CURRENCY) return 'MISMATCH';

  await tx
    .update(payments)
    .set({ status: 'CAPTURED', providerPaymentId: event.providerPaymentId })
    .where(eq(payments.id, payment.id));
  return settleCapturedOrder(tx, order, payment);
}

async function applyRefund(
  tx: Transaction,
  provider: PaymentProvider['name'],
  event: RefundUpdate,
): Promise<Outcome> {
  const [match] = await tx
    .select({ refundId: refunds.id, orderId: payments.orderId })
    .from(refunds)
    .innerJoin(payments, eq(payments.id, refunds.paymentId))
    .where(
      and(
        eq(payments.provider, provider),
        or(
          eq(refunds.providerRefundId, event.providerRefundId),
          event.refundId ? eq(refunds.id, event.refundId) : undefined,
        ),
      ),
    );
  if (!match) return 'UNMATCHED';

  const order = await lockOrder(tx, match.orderId);
  if (!order) throw new Error(`Order ${match.orderId} disappeared`);
  const payment = await lockPayment(tx, order.id);
  const [refund] = await tx
    .select()
    .from(refunds)
    .where(eq(refunds.id, match.refundId))
    .for('update');
  if (!refund || refund.status !== 'PENDING') return 'NO_CHANGE';

  await tx
    .update(refunds)
    .set({ status: event.status, providerRefundId: event.providerRefundId })
    .where(eq(refunds.id, refund.id));
  if (event.status !== 'PROCESSED') return 'APPLIED';

  await tx
    .update(payments)
    .set({ refundedPaise: sql`${payments.refundedPaise} + ${refund.amountPaise}` })
    .where(eq(payments.id, payment.id));
  const isFullyRefunded = payment.refundedPaise + refund.amountPaise === payment.amountPaise;
  if (isFullyRefunded && (order.status === 'CANCELLED' || order.status === 'EXPIRED')) {
    await transitionOrder(tx, order, 'REFUNDED', { actor: SYSTEM, reason: refund.reason });
  }
  return 'APPLIED';
}

/** Applies an event to the order it concerns. Safe to repeat, and in any order. */
export async function applyPaymentEvent(
  tx: Transaction,
  provider: PaymentProvider['name'],
  event: PaymentEvent,
): Promise<Outcome> {
  switch (event.type) {
    case 'captured':
    case 'failed':
      return applyPayment(tx, provider, event);
    case 'refund':
      return applyRefund(tx, provider, event);
    case 'other':
      return 'IGNORED';
  }
}

/**
 * Handles a verified webhook. The event ID and its effects are saved together,
 * so a failure saves neither and the provider's retry starts clean.
 */
export async function receiveWebhook(
  { db, logger }: { db: Database; logger: Logger },
  provider: PaymentProvider['name'],
  message: WebhookMessage,
): Promise<Outcome | 'DUPLICATE'> {
  const outcome = await db.transaction(async (tx) => {
    const [isNew] = await tx
      .insert(webhookEvents)
      .values({
        provider,
        providerEventId: message.eventId,
        type: message.name,
        payload: message.event,
        outcome: 'RECEIVED',
      })
      .onConflictDoNothing()
      .returning({ id: webhookEvents.providerEventId });
    if (!isNew) return 'DUPLICATE' as const;

    const result = await applyPaymentEvent(tx, provider, message.event);
    await tx
      .update(webhookEvents)
      .set({ outcome: result })
      .where(
        and(
          eq(webhookEvents.provider, provider),
          eq(webhookEvents.providerEventId, message.eventId),
        ),
      );
    return result;
  });

  const details = { provider, eventId: message.eventId, name: message.name, outcome };
  if (outcome === 'MISMATCH' || outcome === 'UNMATCHED') {
    logger.error(details, 'Payment webhook needs attention');
  } else {
    logger.info(details, 'Payment webhook handled');
  }
  return outcome;
}
