import { restockRequestSchema, type StockList } from '@darkstore/contracts';
import type { Database } from '@darkstore/db';
import { currentStoreId, currentUser, uuidParam, type Route } from '../../platform/routes';
import type { Forecaster } from '../forecast/forecaster';
import { startRushHour, stopRushHour } from '../rush-hour/rush-hour';
import { describeStore, requireStore } from './overview';
import { planRestock, receiveDelivery } from './restock';
import { listStock } from './stock';

export function managerRoutes({ db, forecast }: { db: Database; forecast: Forecaster }): Route[] {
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
      method: 'post',
      path: '/api/manager/rush-hour',
      access: ['MANAGER'],
      handler: async (req, res) => {
        const storeId = currentStoreId(req);
        await startRushHour(db, { storeId, managerId: currentUser(req).id });
        res.json(await describeStore(db, storeId));
      },
    },
    {
      method: 'post',
      path: '/api/manager/rush-hour/stop',
      access: ['MANAGER'],
      handler: async (req, res) => {
        const storeId = currentStoreId(req);
        await stopRushHour(db, storeId);
        res.json(await describeStore(db, storeId));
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
    {
      method: 'get',
      path: '/api/manager/restock',
      access: ['MANAGER'],
      handler: async (req, res) => {
        res.json(await planRestock(db, forecast, currentStoreId(req)));
      },
    },
    {
      // The caller names the delivery, so repeating the request cannot add it twice.
      method: 'put',
      path: '/api/manager/deliveries/:deliveryId',
      access: ['MANAGER'],
      handler: async (req, res) => {
        const storeId = currentStoreId(req);
        const delivery = {
          id: uuidParam(req, 'deliveryId'),
          storeId,
          managerId: currentUser(req).id,
        };
        await receiveDelivery(db, delivery, restockRequestSchema.parse(req.body));
        res.json(await planRestock(db, forecast, storeId));
      },
    },
  ];
}
