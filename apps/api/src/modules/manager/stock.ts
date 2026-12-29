import type { StockLevel } from '@darkstore/contracts';
import { inventory, products, shelves, type Database } from '@darkstore/db';
import { and, asc, eq, sql, type SQL } from 'drizzle-orm';

const available = sql<number>`(${inventory.onHand} - ${inventory.reserved})`;
const isLow = sql<boolean>`(${available} <= ${inventory.lowStockThreshold})`;

const selectStock = (db: Database, storeId: string, filter?: SQL) =>
  db
    .select({
      productId: products.id,
      name: products.name,
      unit: products.unit,
      shelfCode: shelves.code,
      onHand: inventory.onHand,
      reserved: inventory.reserved,
      threshold: inventory.lowStockThreshold,
      isLow,
    })
    .from(inventory)
    .innerJoin(products, eq(products.id, inventory.productId))
    .innerJoin(shelves, eq(shelves.id, inventory.shelfId))
    .where(and(eq(inventory.storeId, storeId), filter));

/** Products at or below their alert level, the emptiest first. */
export const listLowStock = (db: Database, storeId: string): Promise<StockLevel[]> =>
  selectStock(db, storeId, isLow).orderBy(asc(available), asc(products.name), asc(products.id));

/** Every product, shelf by shelf. */
export const listStock = (db: Database, storeId: string): Promise<StockLevel[]> =>
  selectStock(db, storeId).orderBy(asc(shelves.code), asc(products.name), asc(products.id));
