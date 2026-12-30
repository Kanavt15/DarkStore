import type { PickerWork } from '@darkstore/contracts';
import { expect } from 'vitest';
import type { ErrorBody, Shop } from './shop-helpers';

export type Staff = Awaited<ReturnType<Shop['staff']>>;

export const errorCode = (response: { body: unknown }) => (response.body as ErrorBody).error.code;

/** What a picker's app sends. */
export function pickerActions(shop: Shop) {
  const start = (picker: Staff, ...orderIds: string[]) =>
    shop.call('POST', '/api/picker/trips', { cookie: picker.cookie, body: { orderIds } });
  const resolve = (picker: Staff, itemId: string, pickedQty: number, missingQty: number) =>
    shop.call('POST', `/api/picker/items/${itemId}/resolve`, {
      cookie: picker.cookie,
      body: { pickedQty, missingQty },
    });
  const pack = (picker: Staff, orderId: string) =>
    shop.call('POST', `/api/picker/orders/${orderId}/pack`, { cookie: picker.cookie });
  const handBack = (picker: Staff, orderId: string) =>
    shop.call('POST', `/api/picker/orders/${orderId}/hand-back`, { cookie: picker.cookie });
  const putBack = (picker: Staff, orderId: string) =>
    shop.call('POST', `/api/picker/put-backs/${orderId}/done`, { cookie: picker.cookie });
  const workOf = async (picker: Staff) => {
    const response = await shop.call('GET', '/api/picker/work', { cookie: picker.cookie });
    expect(response.status).toBe(200);
    return response.body as PickerWork;
  };

  return {
    start,
    resolve,
    pack,
    handBack,
    putBack,
    workOf,

    /** Finds everything still open on an order, or on the whole trip. */
    async findAll(picker: Staff, orderId?: string) {
      for (const item of (await workOf(picker)).pick!.items) {
        if (item.isResolved || (orderId && item.orderId !== orderId)) continue;
        expect((await resolve(picker, item.id, item.qty, 0)).status).toBe(200);
      }
    },
  };
}
