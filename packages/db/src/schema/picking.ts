import type { Cell } from '@darkstore/contracts';
import { sql } from 'drizzle-orm';
import { index, integer, jsonb, pgEnum, pgTable, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { createdAt, id, time } from './columns';
import { stores } from './store';
import { users } from './users';

export const pickBatchStatus = pgEnum('pick_batch_status', ['ACTIVE', 'COMPLETED', 'CANCELLED']);

export interface PickRoute {
  /** Shelf visits in walking order. */
  stops: { shelfId: string; cell: Cell; orderItemIds: string[] }[];
  /** Every cell walked, starting and ending at the packing station. */
  path: Cell[];
}

/** One picker's trip through the shelves, covering one or more orders. Distances are in cells. */
export const pickBatches = pgTable(
  'pick_batches',
  {
    id: id(),
    storeId: uuid('store_id')
      .notNull()
      .references(() => stores.id),
    pickerId: uuid('picker_id')
      .notNull()
      .references(() => users.id),
    status: pickBatchStatus('status').notNull().default('ACTIVE'),
    route: jsonb('route').$type<PickRoute>(),
    distance: integer('distance'),
    /** The same stops visited in cart order. */
    cartOrderDistance: integer('cart_order_distance'),
    /** Each order picked on its own optimized trip. */
    unbatchedDistance: integer('unbatched_distance'),
    createdAt: createdAt(),
    completedAt: time('completed_at'),
  },
  (t) => [
    uniqueIndex('pick_batches_one_active_per_picker')
      .on(t.pickerId)
      .where(sql`${t.status} = 'ACTIVE'`),
    index('pick_batches_store_idx').on(t.storeId, t.status),
    index('pick_batches_picker_idx').on(t.pickerId, t.createdAt.desc()),
  ],
);
