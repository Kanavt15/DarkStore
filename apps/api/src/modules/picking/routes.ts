import { resolveItemSchema, startTripSchema } from '@darkstore/contracts';
import type { Database } from '@darkstore/db';
import type { Request, Response } from 'express';
import { currentStoreId, currentUser, uuidParam, type Route } from '../../platform/routes';
import { handBackOrder, packOrder, resolveItem, startTrip } from './pick-order';
import { finishPutBack } from './put-backs';
import { describeWork, type Picker } from './work';

/** Every action answers with the picker's new situation, so the screen needs no second request. */
export function pickingRoutes({ db }: { db: Database }): Route[] {
  const withWork =
    (act?: (picker: Picker, req: Request) => Promise<void>) =>
    async (req: Request, res: Response) => {
      const picker = { id: currentUser(req).id, storeId: currentStoreId(req) };
      await act?.(picker, req);
      res.json(await describeWork(db, picker));
    };

  return [
    { method: 'get', path: '/api/picker/work', access: ['PICKER'], handler: withWork() },
    {
      method: 'post',
      path: '/api/picker/trips',
      access: ['PICKER'],
      handler: withWork((picker, req) =>
        startTrip(db, picker, startTripSchema.parse(req.body).orderIds),
      ),
    },
    {
      method: 'post',
      path: '/api/picker/items/:itemId/resolve',
      access: ['PICKER'],
      handler: withWork((picker, req) =>
        resolveItem(db, picker, uuidParam(req, 'itemId'), resolveItemSchema.parse(req.body)),
      ),
    },
    {
      method: 'post',
      path: '/api/picker/orders/:orderId/pack',
      access: ['PICKER'],
      handler: withWork((picker, req) => packOrder(db, picker, uuidParam(req, 'orderId'))),
    },
    {
      method: 'post',
      path: '/api/picker/orders/:orderId/hand-back',
      access: ['PICKER'],
      handler: withWork((picker, req) => handBackOrder(db, picker, uuidParam(req, 'orderId'))),
    },
    {
      method: 'post',
      path: '/api/picker/put-backs/:orderId/done',
      access: ['PICKER'],
      handler: withWork((picker, req) => finishPutBack(db, picker, uuidParam(req, 'orderId'))),
    },
  ];
}
