import { sql } from 'drizzle-orm';
import {
  bigint,
  boolean,
  check,
  index,
  integer,
  pgEnum,
  pgTable,
  primaryKey,
  text,
  uuid,
} from 'drizzle-orm/pg-core';
import { createdAt, id, time } from './columns';
import { restocks } from './restocks';
import { shelves, stores } from './store';
import { users } from './users';

export const categories = pgTable('categories', {
  id: id(),
  name: text('name').notNull(),
  slug: text('slug').notNull().unique(),
  sortOrder: integer('sort_order').notNull(),
});

export const products = pgTable(
  'products',
  {
    id: id(),
    categoryId: uuid('category_id')
      .notNull()
      .references(() => categories.id),
    sku: text('sku').notNull().unique(),
    name: text('name').notNull(),
    unit: text('unit').notNull(),
    pricePaise: integer('price_paise').notNull(),
    isActive: boolean('is_active').notNull().default(true),
    createdAt: createdAt(),
  },
  (t) => [
    check('products_price_positive', sql`${t.pricePaise} > 0`),
    index('products_category_idx').on(t.categoryId),
    index('products_name_search_idx').using('gin', sql`${t.name} gin_trgm_ops`),
  ],
);

/** Units that can still be sold = on_hand - reserved. */
export const inventory = pgTable(
  'inventory',
  {
    storeId: uuid('store_id')
      .notNull()
      .references(() => stores.id),
    productId: uuid('product_id')
      .notNull()
      .references(() => products.id),
    shelfId: uuid('shelf_id')
      .notNull()
      .references(() => shelves.id),
    onHand: integer('on_hand').notNull(),
    reserved: integer('reserved').notNull().default(0),
    lowStockThreshold: integer('low_stock_threshold').notNull(),
    /** Set when a picker did not find units that should be there, until somebody counts. */
    recountSince: time('recount_since'),
  },
  (t) => [
    primaryKey({ columns: [t.storeId, t.productId] }),
    index('inventory_shelf_idx').on(t.shelfId),
    // Backstops against overselling, should application code ever get it wrong.
    check('inventory_on_hand_not_negative', sql`${t.onHand} >= 0`),
    check('inventory_reserved_not_negative', sql`${t.reserved} >= 0`),
    check('inventory_reserved_within_on_hand', sql`${t.reserved} <= ${t.onHand}`),
    check('inventory_threshold_not_negative', sql`${t.lowStockThreshold} >= 0`),
  ],
);

export const stockMovementReason = pgEnum('stock_movement_reason', [
  'INITIAL',
  'RESERVE',
  'RELEASE',
  'PICK',
  'PICK_MISSING',
  'RETURN_TO_SHELF',
  'RESTOCK',
  'ADJUSTMENT',
]);

/** Append-only ledger. Summing the deltas must reproduce the inventory row. */
export const stockMovements = pgTable(
  'stock_movements',
  {
    id: bigint('id', { mode: 'number' }).primaryKey().generatedAlwaysAsIdentity(),
    storeId: uuid('store_id')
      .notNull()
      .references(() => stores.id),
    productId: uuid('product_id')
      .notNull()
      .references(() => products.id),
    deltaOnHand: integer('delta_on_hand').notNull(),
    deltaReserved: integer('delta_reserved').notNull(),
    reason: stockMovementReason('reason').notNull(),
    /** Not a foreign key, so the ledger never blocks changes to orders. */
    orderId: uuid('order_id'),
    /** The delivery that brought the units, for the reason RESTOCK. */
    restockId: uuid('restock_id').references(() => restocks.id),
    actorId: uuid('actor_id').references(() => users.id),
    createdAt: createdAt(),
  },
  (t) => [
    index('stock_movements_product_idx').on(t.storeId, t.productId, t.id),
    index('stock_movements_order_idx').on(t.orderId),
    check('stock_movements_not_empty', sql`${t.deltaOnHand} <> 0 OR ${t.deltaReserved} <> 0`),
    check(
      'stock_movements_restock_has_delivery',
      sql`(${t.reason} = 'RESTOCK') = (${t.restockId} IS NOT NULL)`,
    ),
  ],
);
