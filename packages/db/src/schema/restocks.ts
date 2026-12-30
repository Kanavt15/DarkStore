import { pgTable, uuid } from 'drizzle-orm/pg-core';
import { createdAt } from './columns';
import { stores } from './store';
import { users } from './users';

/**
 * One delivery put on the shelves. The manager's browser chooses the ID, so sending the
 * same delivery again after a lost reply adds nothing. What was in it is in the ledger.
 */
export const restocks = pgTable('restocks', {
  id: uuid('id').primaryKey(),
  storeId: uuid('store_id')
    .notNull()
    .references(() => stores.id),
  managerId: uuid('manager_id')
    .notNull()
    .references(() => users.id),
  createdAt: createdAt(),
});
