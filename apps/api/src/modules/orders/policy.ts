import { orders, type Database } from '@darkstore/db';
import { eq } from 'drizzle-orm';
import type { Request } from 'express';
import { HttpError } from '../../platform/errors';
import { currentUser } from '../../platform/routes';
import type { AuthUser } from '../auth/access-tokens';
import type { Order } from './transitions';

type OrderOwners = Pick<Order, 'customerId' | 'storeId'>;

/**
 * Who may see an order. The socket rooms below must give the same answer.
 * Pickers get what they need from the picker routes, without addresses or payments.
 */
export function canViewOrder(user: AuthUser, order: OrderOwners): boolean {
  switch (user.role) {
    case 'CUSTOMER':
      return order.customerId === user.id;
    case 'MANAGER':
      return order.storeId === user.storeId;
    case 'PICKER':
      return false;
  }
}

const customerRoom = (customerId: string) => `customer:${customerId}`;
export const managerRoom = (storeId: string) => `managers:${storeId}`;
export const pickerRoom = (storeId: string) => `pickers:${storeId}`;

/** The rooms a user's sockets are put in. */
export function userRooms({ id, role, storeId }: AuthUser): string[] {
  if (role === 'CUSTOMER') return [customerRoom(id)];
  if (!storeId) return [];
  return [role === 'MANAGER' ? managerRoom(storeId) : pickerRoom(storeId)];
}

/** The rooms that hear about changes to an order. */
export const orderRooms = ({ customerId, storeId }: OrderOwners): string[] => [
  customerRoom(customerId),
  managerRoom(storeId),
];

/** The same answer whether the order is missing or someone else's, so neither is revealed. */
export const orderNotFound = () =>
  new HttpError(404, 'ORDER_NOT_FOUND', 'There is no such order on your account');

export async function requireVisibleOrder(
  db: Database,
  req: Request,
  orderId: string,
): Promise<Order> {
  const [order] = await db.select().from(orders).where(eq(orders.id, orderId));
  if (!order || !canViewOrder(currentUser(req), order)) throw orderNotFound();
  return order;
}

/** For actions only the customer who placed the order may take. */
export async function requireOwnOrder(db: Database, req: Request, orderId: string): Promise<Order> {
  const order = await requireVisibleOrder(db, req, orderId);
  if (order.customerId !== currentUser(req).id) throw orderNotFound();
  return order;
}
