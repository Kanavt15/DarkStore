import { describe, expect, it } from 'vitest';
import type { AuthUser } from '../src/modules/auth/access-tokens';
import { canViewOrder, orderRooms, userRooms } from '../src/modules/orders/policy';

const order = { customerId: 'asha', storeId: 'store-1' };
const users: AuthUser[] = [
  { id: 'asha', role: 'CUSTOMER', storeId: null },
  { id: 'someone-else', role: 'CUSTOMER', storeId: null },
  // IDs that happen to match must not help the wrong role.
  { id: 'store-1', role: 'CUSTOMER', storeId: null },
  { id: 'boss', role: 'MANAGER', storeId: 'store-1' },
  { id: 'asha', role: 'MANAGER', storeId: 'store-2' },
  { id: 'boss', role: 'MANAGER', storeId: null },
  { id: 'asha', role: 'PICKER', storeId: 'store-1' },
];

describe('order policy', () => {
  it.each(users)('sends $role $id of $storeId only what they may also open', (user) => {
    const hears = userRooms(user).some((room) => orderRooms(order).includes(room));
    expect(hears).toBe(canViewOrder(user, order));
  });

  it('lets exactly the buyer and the manager of the store see an order', () => {
    expect(users.filter((user) => canViewOrder(user, order))).toEqual([users[0], users[3]]);
  });
});
