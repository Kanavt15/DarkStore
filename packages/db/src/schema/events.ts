import { sql } from 'drizzle-orm';
import {
  bigint,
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
import { products } from './catalog';
import { createdAt, time } from './columns';
import { stores } from './store';

/** Events saved with the change that caused them; the relay publishes them afterwards. */
export const outbox = pgTable(
  'outbox',
  {
    id: bigint('id', { mode: 'number' }).primaryKey().generatedAlwaysAsIdentity(),
    eventId: uuid('event_id').notNull().unique().defaultRandom(),
    type: text('type').notNull(),
    aggregateId: uuid('aggregate_id').notNull(),
    payload: jsonb('payload').$type<Record<string, unknown>>().notNull(),
    createdAt: createdAt(),
    publishedAt: time('published_at'),
  },
  (t) => [
    index('outbox_unpublished_idx')
      .on(t.id)
      .where(sql`${t.publishedAt} IS NULL`),
  ],
);

/** What each consumer has already handled, so a repeated event is a no-op. */
export const processedEvents = pgTable(
  'processed_events',
  {
    consumer: text('consumer').notNull(),
    eventId: uuid('event_id').notNull(),
    processedAt: time('processed_at').notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.consumer, t.eventId] })],
);

/** SEED rows are synthetic history, kept apart from demand measured from real orders. */
export const demandSource = pgEnum('demand_source', ['SEED', 'ORDERS']);

export const hourlyDemand = pgTable(
  'hourly_demand',
  {
    storeId: uuid('store_id')
      .notNull()
      .references(() => stores.id),
    productId: uuid('product_id')
      .notNull()
      .references(() => products.id),
    hour: time('hour').notNull(),
    source: demandSource('source').notNull(),
    units: integer('units').notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.storeId, t.productId, t.hour, t.source] }),
    index('hourly_demand_store_hour_idx').on(t.storeId, t.hour),
    check('hourly_demand_units_not_negative', sql`${t.units} >= 0`),
  ],
);
