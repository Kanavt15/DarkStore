import type { ManagerOverview } from '@darkstore/contracts';
import { inventory, products, shelves, stores, type Database } from '@darkstore/db';
import { and, asc, count, eq, lte, sql, sum } from 'drizzle-orm';
import { HttpError } from '../../platform/errors';
import { currentStoreId, type Route } from '../../platform/routes';

export function managerRoutes({ db }: { db: Database }): Route[] {
  return [
    {
      method: 'get',
      path: '/api/manager/overview',
      access: ['MANAGER'],
      handler: async (req, res) => {
        const storeId = currentStoreId(req);
        const available = sql<number>`${inventory.onHand} - ${inventory.reserved}`;

        const [[store], [stock], [shelfTotal], lowStock] = await Promise.all([
          db
            .select({ id: stores.id, name: stores.name })
            .from(stores)
            .where(eq(stores.id, storeId)),
          db
            .select({ productCount: count(), unitsOnHand: sum(inventory.onHand).mapWith(Number) })
            .from(inventory)
            .where(eq(inventory.storeId, storeId)),
          db.select({ total: count() }).from(shelves).where(eq(shelves.storeId, storeId)),
          db
            .select({
              productId: products.id,
              name: products.name,
              unit: products.unit,
              shelfCode: shelves.code,
              available,
              threshold: inventory.lowStockThreshold,
            })
            .from(inventory)
            .innerJoin(products, eq(products.id, inventory.productId))
            .innerJoin(shelves, eq(shelves.id, inventory.shelfId))
            .where(and(eq(inventory.storeId, storeId), lte(available, inventory.lowStockThreshold)))
            .orderBy(asc(available), asc(products.name)),
        ]);
        if (!store) throw new HttpError(404, 'STORE_NOT_FOUND', 'Your store no longer exists');

        const body: ManagerOverview = {
          store,
          productCount: stock?.productCount ?? 0,
          unitsOnHand: stock?.unitsOnHand ?? 0,
          shelfCount: shelfTotal?.total ?? 0,
          lowStock,
        };
        res.json(body);
      },
    },
  ];
}
