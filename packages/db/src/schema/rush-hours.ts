import { sql } from 'drizzle-orm';
import { check, index, integer, pgTable, uuid } from 'drizzle-orm/pg-core';
import { id, time } from './columns';
import { stores } from './store';
import { users } from './users';

/** A demo in which simulated customers order and simulated pickers pick. */
export const rushHours = pgTable(
  'rush_hours',
  {
    id: id(),
    storeId: uuid('store_id')
      .notNull()
      .references(() => stores.id),
    startedBy: uuid('started_by')
      .notNull()
      .references(() => users.id),
    startedAt: time('started_at').notNull().defaultNow(),
    /** Moved to the present when a manager stops it early. */
    endsAt: time('ends_at').notNull(),
    plannedOrders: integer('planned_orders').notNull(),
    /** Counted before each order is placed, so two workers never place the same one. */
    sentOrders: integer('sent_orders').notNull().default(0),
  },
  (t) => [
    index('rush_hours_store_idx').on(t.storeId, t.endsAt.desc()),
    check(
      'rush_hours_sent_within_plan',
      sql`${t.sentOrders} >= 0 AND ${t.sentOrders} <= ${t.plannedOrders}`,
    ),
  ],
);
