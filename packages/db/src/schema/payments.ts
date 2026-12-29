import { PAYMENT_PROVIDERS } from '@darkstore/contracts';
import { sql } from 'drizzle-orm';
import {
  check,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  primaryKey,
  text,
  uuid,
} from 'drizzle-orm/pg-core';
import { createdAt, id, time } from './columns';
import { orders } from './orders';
import { users } from './users';

export const paymentProvider = pgEnum('payment_provider', PAYMENT_PROVIDERS);
export const paymentStatus = pgEnum('payment_status', ['CREATED', 'FAILED', 'CAPTURED']);
export const refundStatus = pgEnum('refund_status', ['PENDING', 'PROCESSED', 'FAILED']);

/** Written in the same transaction as the order, so a retry finds the order or nothing. */
export const idempotencyKeys = pgTable(
  'idempotency_keys',
  {
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    key: text('key').notNull(),
    requestHash: text('request_hash').notNull(),
    orderId: uuid('order_id')
      .notNull()
      .references(() => orders.id),
    createdAt: createdAt(),
  },
  (t) => [
    primaryKey({ columns: [t.userId, t.key] }),
    index('idempotency_keys_created_idx').on(t.createdAt),
  ],
);

export const payments = pgTable(
  'payments',
  {
    id: id(),
    orderId: uuid('order_id')
      .notNull()
      .unique()
      .references(() => orders.id),
    provider: paymentProvider('provider').notNull(),
    providerOrderId: text('provider_order_id').unique(),
    providerPaymentId: text('provider_payment_id').unique(),
    status: paymentStatus('status').notNull().default('CREATED'),
    amountPaise: integer('amount_paise').notNull(),
    refundedPaise: integer('refunded_paise').notNull().default(0),
    /** While set in the future, one request is creating the provider order. */
    providerLeaseUntil: time('provider_lease_until'),
    createdAt: createdAt(),
  },
  (t) => [
    check('payments_amount_positive', sql`${t.amountPaise} > 0`),
    check('payments_refund_within_amount', sql`${t.refundedPaise} BETWEEN 0 AND ${t.amountPaise}`),
  ],
);

export const refunds = pgTable(
  'refunds',
  {
    id: id(),
    paymentId: uuid('payment_id')
      .notNull()
      .references(() => payments.id),
    amountPaise: integer('amount_paise').notNull(),
    reason: text('reason').notNull(),
    /** Names why the refund exists, so asking twice creates it once. */
    dedupeKey: text('dedupe_key').notNull().unique(),
    providerRefundId: text('provider_refund_id').unique(),
    status: refundStatus('status').notNull().default('PENDING'),
    attempts: integer('attempts').notNull().default(0),
    /** Moved forward when a worker takes the refund, which also keeps other workers off it. */
    nextAttemptAt: time('next_attempt_at').notNull().defaultNow(),
    createdAt: createdAt(),
  },
  (t) => [
    check('refunds_amount_positive', sql`${t.amountPaise} > 0`),
    index('refunds_payment_idx').on(t.paymentId),
    index('refunds_pending_idx')
      .on(t.nextAttemptAt)
      .where(sql`${t.status} = 'PENDING'`),
  ],
);

export const webhookEvents = pgTable(
  'webhook_events',
  {
    provider: paymentProvider('provider').notNull(),
    providerEventId: text('provider_event_id').notNull(),
    type: text('type').notNull(),
    payload: jsonb('payload').notNull(),
    outcome: text('outcome').notNull(),
    receivedAt: time('received_at').notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.provider, t.providerEventId] })],
);
