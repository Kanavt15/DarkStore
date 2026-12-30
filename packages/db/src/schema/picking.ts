import type { Cell } from '@darkstore/contracts';
import { sql } from 'drizzle-orm';
import { index, integer, jsonb, pgEnum, pgTable, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { createdAt, id, time } from './columns';
import { stores } from './store';
import { users } from './users';

export const pickBatchStatus = pgEnum('pick_batch_status', ['ACTIVE', 'COMPLETED', 'CANCELLED']);

/** Shelf visits in walking order. */
export type PickRoute = { shelfId: string; itemIds: string[] }[];

/**
 * One picker's trip through the shelves, covering one or more orders. Distances are the
 * walk in metres as planned at the start, from the packing station and back.
 */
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
    /** Every order the trip began with. Its place here, from 1, is the number of its bag. */
    orderIds: uuid('order_ids')
      .array()
      .notNull()
      .default(sql`'{}'::uuid[]`),
    route: jsonb('route').$type<PickRoute>(),
    distance: integer('distance'),
    /** The same shelves in the order the items were added to the cart. */
    cartOrderDistance: integer('cart_order_distance'),
    /** One optimized trip per order. */
    unbatchedDistance: integer('unbatched_distance'),
    createdAt: createdAt(),
    /** When the rest was last planned again because an order left, and from where. */
    replannedAt: time('replanned_at'),
    replannedFrom: jsonb('replanned_from').$type<Cell>(),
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
