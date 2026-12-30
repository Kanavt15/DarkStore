import { sql } from 'drizzle-orm';
import { check, index, pgTable, uuid } from 'drizzle-orm/pg-core';
import { createdAt, time } from './columns';
import { orders } from './orders';
import { stores } from './store';
import { users } from './users';

/** A cancelled order whose items are in a bag, until somebody has put them on their shelves. */
export const putBacks = pgTable(
  'put_backs',
  {
    orderId: uuid('order_id')
      .primaryKey()
      .references(() => orders.id),
    storeId: uuid('store_id')
      .notNull()
      .references(() => stores.id),
    createdAt: createdAt(),
    doneAt: time('done_at'),
    doneBy: uuid('done_by').references(() => users.id),
  },
  (t) => [
    index('put_backs_open_idx')
      .on(t.storeId, t.createdAt)
      .where(sql`${t.doneAt} IS NULL`),
    check('put_backs_done_by_someone', sql`(${t.doneAt} IS NULL) = (${t.doneBy} IS NULL)`),
  ],
);
