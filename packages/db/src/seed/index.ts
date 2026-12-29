import { sql } from 'drizzle-orm';
import type { Database } from '../client';
import { hashPassword } from '../passwords';
import {
  categories,
  inventory,
  products,
  shelves,
  stockMovements,
  stores,
  users,
} from '../schema/index';
import { catalog } from './catalog';
import { planShelves, storeLayout } from './layout';

export const DEMO_STORE_NAME = 'Indiranagar store';

export const demoUsers = [
  { email: 'customer@darkstore.test', name: 'Asha Rao', role: 'CUSTOMER' },
  { email: 'picker@darkstore.test', name: 'Imran Sheikh', role: 'PICKER' },
  { email: 'manager@darkstore.test', name: 'Meera Nair', role: 'MANAGER' },
] as const;

/** Repeatable opening stock: mostly 18-60 units, and every 17th product starts low. */
function openingStock(index: number): { onHand: number; lowStockThreshold: number } {
  const lowStockThreshold = 8 + (index % 3) * 2;
  const onHand = index % 17 === 4 ? 2 + (index % 5) : 18 + ((index * 37) % 43);
  return { onHand, lowStockThreshold };
}

/**
 * Loads the demo store. Safe to run again: catalogue details and demo passwords
 * are refreshed, while stock that already exists is left alone.
 */
export async function seedDatabase(db: Database, options: { demoPassword: string }) {
  const passwordHash = await hashPassword(options.demoPassword);

  return db.transaction(async (tx) => {
    const [store] = await tx
      .insert(stores)
      .values({ name: DEMO_STORE_NAME, layout: storeLayout })
      .onConflictDoUpdate({ target: stores.name, set: { layout: storeLayout } })
      .returning();
    if (!store) throw new Error('Could not create the store');

    const plan = planShelves();
    const shelfRows = await tx
      .insert(shelves)
      .values(
        plan.map(({ code, cell, access }) => ({
          storeId: store.id,
          code,
          x: cell.x,
          y: cell.y,
          accessX: access.x,
          accessY: access.y,
        })),
      )
      .onConflictDoUpdate({
        target: [shelves.storeId, shelves.code],
        set: {
          x: sql`excluded.x`,
          y: sql`excluded.y`,
          accessX: sql`excluded.access_x`,
          accessY: sql`excluded.access_y`,
        },
      })
      .returning({ id: shelves.id, code: shelves.code });
    const shelfIds = new Map(shelfRows.map((shelf) => [shelf.code, shelf.id]));

    const categoryRows = await tx
      .insert(categories)
      .values(catalog.map(({ name, slug }, sortOrder) => ({ name, slug, sortOrder })))
      .onConflictDoUpdate({
        target: categories.slug,
        set: { name: sql`excluded.name`, sortOrder: sql`excluded.sort_order` },
      })
      .returning({ id: categories.id, slug: categories.slug });
    const categoryIds = new Map(categoryRows.map((category) => [category.slug, category.id]));

    const items = catalog.flatMap((category) =>
      category.products.map(([name, unit, rupees], index) => ({
        categoryId: categoryIds.get(category.slug)!,
        sku: `${category.skuPrefix}-${String(index + 1).padStart(3, '0')}`,
        name,
        unit,
        pricePaise: rupees * 100,
        isCold: category.isCold,
      })),
    );
    const productRows = await tx
      .insert(products)
      .values(items)
      .onConflictDoUpdate({
        target: products.sku,
        set: {
          categoryId: sql`excluded.category_id`,
          name: sql`excluded.name`,
          unit: sql`excluded.unit`,
          pricePaise: sql`excluded.price_paise`,
        },
      })
      .returning({ id: products.id, sku: products.sku });
    const productIds = new Map(productRows.map((product) => [product.sku, product.id]));

    // Fill cold and ambient shelves separately, spreading products evenly in catalogue order.
    const stockRows = [true, false].flatMap((isCold) => {
      const zoneShelves = plan.filter((shelf) => shelf.isCold === isCold);
      const zoneItems = items.filter((item) => item.isCold === isCold);
      return zoneItems.map((item, index) => {
        const shelf = zoneShelves[Math.floor((index * zoneShelves.length) / zoneItems.length)]!;
        return {
          storeId: store.id,
          productId: productIds.get(item.sku)!,
          shelfId: shelfIds.get(shelf.code)!,
          ...openingStock(items.indexOf(item)),
        };
      });
    });
    const newStock = await tx
      .insert(inventory)
      .values(stockRows)
      .onConflictDoNothing()
      .returning({ productId: inventory.productId, onHand: inventory.onHand });
    if (newStock.length > 0) {
      await tx.insert(stockMovements).values(
        newStock.map(({ productId, onHand }) => ({
          storeId: store.id,
          productId,
          deltaOnHand: onHand,
          deltaReserved: 0,
          reason: 'INITIAL' as const,
        })),
      );
    }

    await tx
      .insert(users)
      .values(
        demoUsers.map((user) => ({
          ...user,
          passwordHash,
          storeId: user.role === 'CUSTOMER' ? null : store.id,
        })),
      )
      .onConflictDoUpdate({ target: users.email, set: { passwordHash } });

    return {
      storeId: store.id,
      storeName: store.name,
      shelves: shelfRows.length,
      products: productRows.length,
      users: demoUsers.map((user) => user.email),
    };
  });
}
