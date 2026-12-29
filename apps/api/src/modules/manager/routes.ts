import type { StockList } from '@darkstore/contracts';
import type { Database } from '@darkstore/db';
import { currentStoreId, type Route } from '../../platform/routes';
import { describeStore, requireStore } from './overview';
import { listStock } from './stock';

export function managerRoutes({ db }: { db: Database }): Route[] {
  return [
    {
      method: 'get',
      path: '/api/manager/overview',
      access: ['MANAGER'],
      handler: async (req, res) => {
        res.json(await describeStore(db, currentStoreId(req)));
      },
    },
    {
      method: 'get',
      path: '/api/manager/stock',
      access: ['MANAGER'],
      handler: async (req, res) => {
        const storeId = currentStoreId(req);
        const [store, products] = await Promise.all([
          requireStore(db, storeId),
          listStock(db, storeId),
        ]);
        const body: StockList = { store, products };
        res.json(body);
      },
    },
  ];
}
