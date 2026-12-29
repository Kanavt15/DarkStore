import type { StorePlan } from '@darkstore/contracts';
import { shelves, stores, type Database } from '@darkstore/db';
import { asc, eq } from 'drizzle-orm';
import { HttpError } from '../../platform/errors';
import { currentStoreId, type Route } from '../../platform/routes';

export function storeRoutes({ db }: { db: Database }): Route[] {
  return [
    {
      method: 'get',
      path: '/api/store/plan',
      access: ['PICKER', 'MANAGER'],
      handler: async (req, res) => {
        const storeId = currentStoreId(req);
        const [[store], shelfRows] = await Promise.all([
          db.select().from(stores).where(eq(stores.id, storeId)),
          db
            .select({ code: shelves.code, x: shelves.x, y: shelves.y })
            .from(shelves)
            .where(eq(shelves.storeId, storeId))
            .orderBy(asc(shelves.code)),
        ]);
        if (!store) throw new HttpError(404, 'STORE_NOT_FOUND', 'Your store no longer exists');

        const { id, name, layout } = store;
        const body: StorePlan = { store: { id, name }, layout, shelves: shelfRows };
        res.json(body);
      },
    },
  ];
}
