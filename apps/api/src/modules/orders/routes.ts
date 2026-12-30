import {
  checkoutRequestSchema,
  customerCanCancel,
  idempotencyKeySchema,
  managerCanCancel,
  type CheckoutResponse,
  type OrderDetail,
  type OrderList,
} from '@darkstore/contracts';
import { orderEvents, orderItems, orders, payments, refunds, type Database } from '@darkstore/db';
import { and, asc, desc, eq, ne, sql } from 'drizzle-orm';
import type { Redis } from 'ioredis';
import type { Logger } from 'pino';
import type { Config } from '../../platform/config';
import { HttpError } from '../../platform/errors';
import { createLimiter } from '../../platform/rate-limit';
import { currentUser, uuidParam, type Route } from '../../platform/routes';
import { placeOrder } from '../checkout/place-order';
import { openPaymentSession } from '../payments/session';
import type { PaymentSetup } from '../payments/setup';
import { cancelOrder } from './cancel';
import { orderNotFound, requireVisibleOrder } from './policy';
import { lockOrder, type Order } from './transitions';

export const CHECKOUTS_PER_MINUTE = 30;

async function describeOrder(db: Database, order: Order): Promise<OrderDetail> {
  const [items, events, [payment]] = await Promise.all([
    db
      .select({
        productId: orderItems.productId,
        name: orderItems.name,
        unit: orderItems.unit,
        unitPricePaise: orderItems.unitPricePaise,
        qty: orderItems.qty,
        // Until the order is packed a picker can still change this.
        missingQty:
          order.status === 'PICKING' || order.status === 'PAID'
            ? sql<number>`0`.mapWith(Number)
            : orderItems.missingQty,
      })
      .from(orderItems)
      .where(eq(orderItems.orderId, order.id))
      .orderBy(asc(orderItems.name)),
    db
      .select({
        version: orderEvents.version,
        status: orderEvents.toStatus,
        at: orderEvents.createdAt,
      })
      .from(orderEvents)
      .where(eq(orderEvents.orderId, order.id))
      .orderBy(asc(orderEvents.version)),
    db
      .select({
        status: payments.status,
        refundedPaise: payments.refundedPaise,
        refundPendingPaise: sql<number>`coalesce(sum(${refunds.amountPaise}), 0)`.mapWith(Number),
      })
      .from(payments)
      .leftJoin(refunds, and(eq(refunds.paymentId, payments.id), ne(refunds.status, 'PROCESSED')))
      .where(eq(payments.orderId, order.id))
      .groupBy(payments.id),
  ]);
  if (!payment) throw new Error(`Order ${order.id} has no payment`);

  return {
    id: order.id,
    status: order.status,
    version: order.version,
    subtotalPaise: order.subtotalPaise,
    deliveryFeePaise: order.deliveryFeePaise,
    totalPaise: order.totalPaise,
    unitCount: items.reduce((total, item) => total + item.qty, 0),
    deliveryAddress: order.deliveryAddress,
    createdAt: order.createdAt.toISOString(),
    reservationExpiresAt: order.reservationExpiresAt.toISOString(),
    promisedAt: order.promisedAt?.toISOString() ?? null,
    items,
    events: events.map((event) => ({ ...event, at: event.at.toISOString() })),
    payment,
  };
}

export function orderRoutes(deps: {
  db: Database;
  redis: Redis;
  config: Config;
  logger: Logger;
  payments: PaymentSetup;
}): Route[] {
  const { db, redis, config, logger } = deps;
  const { providers } = deps.payments;
  const checkoutLimiter = createLimiter(redis, {
    name: 'checkout',
    points: CHECKOUTS_PER_MINUTE,
    windowSeconds: 60,
  });

  return [
    {
      method: 'post',
      path: '/api/checkout',
      access: ['CUSTOMER'],
      handler: async (req, res) => {
        const customerId = currentUser(req).id;
        await checkoutLimiter.consume(customerId);
        const { orderId, isReplay } = await placeOrder(db, {
          customerId,
          idempotencyKey: idempotencyKeySchema.parse(req.get('Idempotency-Key')),
          request: checkoutRequestSchema.parse(req.body),
          provider: providers.active.name,
          reservationTtlSeconds: config.RESERVATION_TTL_SECONDS,
        });
        const payment = await openPaymentSession({ db, providers, logger }, orderId);
        if (isReplay) res.set('Idempotency-Replayed', 'true');
        const body: CheckoutResponse = { orderId, payment };
        res.status(201).json(body);
      },
    },
    {
      method: 'get',
      path: '/api/orders',
      access: ['CUSTOMER'],
      handler: async (req, res) => {
        const rows = await db
          .select({
            id: orders.id,
            status: orders.status,
            totalPaise: orders.totalPaise,
            createdAt: orders.createdAt,
            unitCount: sql<number>`sum(${orderItems.qty})`.mapWith(Number),
          })
          .from(orders)
          .innerJoin(orderItems, eq(orderItems.orderId, orders.id))
          .where(eq(orders.customerId, currentUser(req).id))
          .groupBy(orders.id)
          .orderBy(desc(orders.createdAt))
          .limit(50);
        const body: OrderList = {
          orders: rows.map((row) => ({ ...row, createdAt: row.createdAt.toISOString() })),
        };
        res.json(body);
      },
    },
    {
      method: 'get',
      path: '/api/orders/:orderId',
      access: ['CUSTOMER', 'MANAGER'],
      handler: async (req, res) => {
        const order = await requireVisibleOrder(db, req, uuidParam(req, 'orderId'));
        res.json(await describeOrder(db, order));
      },
    },
    {
      method: 'post',
      path: '/api/orders/:orderId/cancel',
      access: ['CUSTOMER', 'MANAGER'],
      handler: async (req, res) => {
        const { id } = await requireVisibleOrder(db, req, uuidParam(req, 'orderId'));
        const user = currentUser(req);
        const isManager = user.role === 'MANAGER';
        const canCancel = isManager ? managerCanCancel : customerCanCancel;
        const cancelled = await db.transaction(async (tx) => {
          const order = await lockOrder(tx, id);
          if (!order) throw orderNotFound();
          if (order.status === 'CANCELLED' || order.status === 'REFUNDED') return order;
          if (!canCancel(order.status)) {
            throw new HttpError(409, 'CANNOT_CANCEL', 'This order can no longer be cancelled');
          }
          return cancelOrder(tx, order, {
            actor: { type: isManager ? 'MANAGER' : 'CUSTOMER', id: user.id },
            reason: isManager ? 'Cancelled by the store' : 'Cancelled by the customer',
          });
        });
        res.json(await describeOrder(db, cancelled));
      },
    },
  ];
}
