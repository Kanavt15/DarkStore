import type { StoreLayout } from '@darkstore/contracts';
import { integer, jsonb, pgTable, text, unique, uuid } from 'drizzle-orm/pg-core';
import { createdAt, id } from './columns';

export const stores = pgTable('stores', {
  id: id(),
  name: text('name').notNull().unique(),
  layout: jsonb('layout').$type<StoreLayout>().notNull(),
  createdAt: createdAt(),
});

/** One shelf bay. A picker stands on the access cell to reach it. */
export const shelves = pgTable(
  'shelves',
  {
    id: id(),
    storeId: uuid('store_id')
      .notNull()
      .references(() => stores.id),
    code: text('code').notNull(),
    x: integer('x').notNull(),
    y: integer('y').notNull(),
    accessX: integer('access_x').notNull(),
    accessY: integer('access_y').notNull(),
  },
  (t) => [
    unique('shelves_store_code_unique').on(t.storeId, t.code),
    unique('shelves_store_cell_unique').on(t.storeId, t.x, t.y),
  ],
);
