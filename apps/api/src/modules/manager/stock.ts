import type { StockLevel, StockList } from '@darkstore/contracts';
import { inventory, products, shelves, type Database } from '@darkstore/db';
import { and, asc, count, eq, isNotNull, sql, type SQL } from 'drizzle-orm';
import { requireStore } from './store';

const available = sql<number>`(${inventory.onHand} - ${inventory.reserved})`;
const isLow = sql<boolean>`(${available} <= ${inventory.lowStockThreshold})`;

async function readStock(db: Database, storeId: string, order: SQL, filter?: SQL) {
  const rows = await db
    .select({
      productId: products.id,
      name: products.name,
      unit: products.unit,
      shelfCode: shelves.code,
      onHand: inventory.onHand,
      reserved: inventory.reserved,
      threshold: inventory.lowStockThreshold,
      isLow,
      recountSince: inventory.recountSince,
    })
    .from(inventory)
    .innerJoin(products, eq(products.id, inventory.productId))
    .innerJoin(shelves, eq(shelves.id, inventory.shelfId))
    .where(and(eq(inventory.storeId, storeId), filter))
    .orderBy(order, asc(products.name), asc(products.id));
  return rows.map(({ recountSince, ...row }): StockLevel => ({
    ...row,
    recountSince: recountSince?.toISOString() ?? null,
  }));
}

/** Products at or below their alert level, the emptiest first. */
export const listLowStock = (db: Database, storeId: string): Promise<StockLevel[]> =>
  readStock(db, storeId, asc(available), isLow);

/** Every product, shelf by shelf. */
export const listStock = (db: Database, storeId: string): Promise<StockLevel[]> =>
  readStock(db, storeId, asc(shelves.code));

/** How many products somebody should count again. */
export async function countRecounts(db: Database, storeId: string): Promise<number> {
  const [row] = await db
    .select({ total: count() })
    .from(inventory)
    .where(and(eq(inventory.storeId, storeId), isNotNull(inventory.recountSince)));
  return row!.total;
}

export async function describeStock(db: Database, storeId: string): Promise<StockList> {
  const [store, products] = await Promise.all([requireStore(db, storeId), listStock(db, storeId)]);
  return { store, products };
}
