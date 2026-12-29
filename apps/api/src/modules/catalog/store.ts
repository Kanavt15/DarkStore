import { MAX_QTY_PER_ITEM } from '@darkstore/contracts';
import { inventory, products, stores, type Queryable } from '@darkstore/db';
import { asc, sql } from 'drizzle-orm';

/** The store customers order from. There is one today; choosing between several starts here. */
export async function customerStoreId(db: Queryable): Promise<string> {
  const [store] = await db
    .select({ id: stores.id })
    .from(stores)
    .orderBy(asc(stores.createdAt))
    .limit(1);
  if (!store) throw new Error('No store exists. Run "pnpm db:seed".');
  return store.id;
}

/** Product columns that are safe to show anyone. Stock is capped so exact levels stay private. */
export const publicProduct = {
  id: products.id,
  name: products.name,
  unit: products.unit,
  pricePaise: products.pricePaise,
  maxQty: sql<number>`CASE WHEN ${products.isActive}
    THEN least(${inventory.onHand} - ${inventory.reserved}, ${sql.raw(String(MAX_QTY_PER_ITEM))})
    ELSE 0 END`.mapWith(Number),
};
