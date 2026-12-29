import { ORDER_STATUSES, RESERVATION_STATUSES, type DeliveryAddress } from '@darkstore/contracts';
import { sql } from 'drizzle-orm';
import {
  bigint,
  boolean,
  check,
  foreignKey,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  primaryKey,
  text,
  unique,
  uuid,
} from 'drizzle-orm/pg-core';
import { inventory, products } from './catalog';
import { createdAt, id, time } from './columns';
import { pickBatches } from './picking';
import { stores } from './store';
import { users } from './users';

export const orderStatus = pgEnum('order_status', ORDER_STATUSES);
export const reservationStatus = pgEnum('reservation_status', RESERVATION_STATUSES);
export const actorType = pgEnum('actor_type', ['CUSTOMER', 'PICKER', 'MANAGER', 'SYSTEM']);

export const cartItems = pgTable(
  'cart_items',
  {
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    productId: uuid('product_id')
      .notNull()
      .references(() => products.id),
    qty: integer('qty').notNull(),
    addedAt: time('added_at').notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.userId, t.productId] }),
    check('cart_items_qty_range', sql`${t.qty} BETWEEN 1 AND 20`),
  ],
);

export const orders = pgTable(
  'orders',
  {
    id: id(),
    storeId: uuid('store_id')
      .notNull()
      .references(() => stores.id),
    customerId: uuid('customer_id')
      .notNull()
      .references(() => users.id),
    batchId: uuid('batch_id').references(() => pickBatches.id),
    status: orderStatus('status').notNull().default('PENDING_PAYMENT'),
    /** Goes up by one on every status change; clients use it to drop stale updates. */
    version: integer('version').notNull().default(1),
    subtotalPaise: integer('subtotal_paise').notNull(),
    deliveryFeePaise: integer('delivery_fee_paise').notNull(),
    totalPaise: integer('total_paise').notNull(),
    deliveryAddress: jsonb('delivery_address').$type<DeliveryAddress>().notNull(),
    reservationExpiresAt: time('reservation_expires_at').notNull(),
    paidAt: time('paid_at'),
    promisedAt: time('promised_at'),
    isSimulated: boolean('is_simulated').notNull().default(false),
    createdAt: createdAt(),
  },
  (t) => [
    check(
      'orders_amounts_valid',
      sql`${t.subtotalPaise} > 0 AND ${t.deliveryFeePaise} >= 0 AND ${t.totalPaise} = ${t.subtotalPaise} + ${t.deliveryFeePaise}`,
    ),
    index('orders_customer_idx').on(t.customerId, t.createdAt.desc()),
    index('orders_store_status_idx').on(t.storeId, t.status),
    index('orders_batch_idx').on(t.batchId),
    index('orders_expiry_idx')
      .on(t.reservationExpiresAt)
      .where(sql`${t.status} = 'PENDING_PAYMENT'`),
    index('orders_delivery_idx')
      .on(t.status)
      .where(sql`${t.status} IN ('PACKED', 'OUT_FOR_DELIVERY')`),
  ],
);

/** Name, unit and price are copied from the product, so later edits never change an order. */
export const orderItems = pgTable(
  'order_items',
  {
    id: id(),
    orderId: uuid('order_id')
      .notNull()
      .references(() => orders.id),
    productId: uuid('product_id')
      .notNull()
      .references(() => products.id),
    /** Place in the cart, from 0. Optimized routes are compared with picking in this order. */
    position: integer('position').notNull(),
    name: text('name').notNull(),
    unit: text('unit').notNull(),
    unitPricePaise: integer('unit_price_paise').notNull(),
    qty: integer('qty').notNull(),
    pickedQty: integer('picked_qty').notNull().default(0),
    missingQty: integer('missing_qty').notNull().default(0),
    resolvedAt: time('resolved_at'),
  },
  (t) => [
    unique('order_items_order_product_unique').on(t.orderId, t.productId),
    unique('order_items_order_position_unique').on(t.orderId, t.position),
    check('order_items_price_positive', sql`${t.unitPricePaise} > 0`),
    check('order_items_qty_positive', sql`${t.qty} > 0`),
    check(
      'order_items_resolved_within_qty',
      sql`${t.pickedQty} >= 0 AND ${t.missingQty} >= 0 AND ${t.pickedQty} + ${t.missingQty} <= ${t.qty}`,
    ),
  ],
);

export const reservations = pgTable(
  'reservations',
  {
    id: id(),
    orderId: uuid('order_id').notNull(),
    productId: uuid('product_id').notNull(),
    storeId: uuid('store_id').notNull(),
    qty: integer('qty').notNull(),
    status: reservationStatus('status').notNull().default('HELD'),
    createdAt: createdAt(),
  },
  (t) => [
    unique('reservations_order_product_unique').on(t.orderId, t.productId),
    foreignKey({
      name: 'reservations_order_item_fk',
      columns: [t.orderId, t.productId],
      foreignColumns: [orderItems.orderId, orderItems.productId],
    }),
    foreignKey({
      name: 'reservations_inventory_fk',
      columns: [t.storeId, t.productId],
      foreignColumns: [inventory.storeId, inventory.productId],
    }),
    check('reservations_qty_positive', sql`${t.qty} > 0`),
    index('reservations_product_status_idx').on(t.storeId, t.productId, t.status),
  ],
);

/** Append-only history: one row per status change, numbered by the order's version. */
export const orderEvents = pgTable(
  'order_events',
  {
    id: bigint('id', { mode: 'number' }).primaryKey().generatedAlwaysAsIdentity(),
    orderId: uuid('order_id')
      .notNull()
      .references(() => orders.id),
    version: integer('version').notNull(),
    fromStatus: orderStatus('from_status'),
    toStatus: orderStatus('to_status').notNull(),
    actorType: actorType('actor_type').notNull(),
    actorId: uuid('actor_id').references(() => users.id),
    reason: text('reason'),
    createdAt: createdAt(),
  },
  (t) => [
    unique('order_events_order_version_unique').on(t.orderId, t.version),
    check('order_events_first_has_no_origin', sql`(${t.version} = 1) = (${t.fromStatus} IS NULL)`),
  ],
);
