import { sql } from 'drizzle-orm';
import { check, foreignKey, index, integer, pgTable, uuid } from 'drizzle-orm/pg-core';
import { inventory } from './catalog';
import { createdAt } from './columns';
import { users } from './users';

/**
 * What a manager counted on one shelf. The manager's browser chooses the ID, so sending the
 * same count again after a lost reply cannot undo what was sold in the meantime.
 */
export const stockCounts = pgTable(
  'stock_counts',
  {
    id: uuid('id').primaryKey(),
    storeId: uuid('store_id').notNull(),
    productId: uuid('product_id').notNull(),
    managerId: uuid('manager_id')
      .notNull()
      .references(() => users.id),
    counted: integer('counted').notNull(),
    /** Units promised to customers who have paid, beyond what was really there. */
    shortBy: integer('short_by').notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    index('stock_counts_product_idx').on(t.storeId, t.productId, t.createdAt),
    foreignKey({
      name: 'stock_counts_inventory_fk',
      columns: [t.storeId, t.productId],
      foreignColumns: [inventory.storeId, inventory.productId],
    }),
    check('stock_counts_not_negative', sql`${t.counted} >= 0 AND ${t.shortBy} >= 0`),
  ],
);
