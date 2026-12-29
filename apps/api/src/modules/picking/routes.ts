import type { PickerOverview } from '@darkstore/contracts';
import { inventory, shelves, stores, type Database } from '@darkstore/db';
import { count, countDistinct, eq, sql } from 'drizzle-orm';
import { HttpError } from '../../platform/errors';
import { currentStoreId, type Route } from '../../platform/routes';

export function pickingRoutes({ db }: { db: Database }): Route[] {
  return [
    {
      method: 'get',
      path: '/api/picker/overview',
      access: ['PICKER'],
      handler: async (req, res) => {
        const storeId = currentStoreId(req);
        const aisle = sql<string>`split_part(${shelves.code}, '-', 1)`;

        const [[store], aisles] = await Promise.all([
          db
            .select({ id: stores.id, name: stores.name })
            .from(stores)
            .where(eq(stores.id, storeId)),
          db
            .select({
              aisle,
              shelves: countDistinct(shelves.id),
              products: count(inventory.productId),
            })
            .from(shelves)
            .leftJoin(inventory, eq(inventory.shelfId, shelves.id))
            .where(eq(shelves.storeId, storeId))
            .groupBy(aisle)
            .orderBy(aisle),
        ]);
        if (!store) throw new HttpError(404, 'STORE_NOT_FOUND', 'Your store no longer exists');

        const body: PickerOverview = { store, aisles };
        res.json(body);
      },
    },
  ];
}
