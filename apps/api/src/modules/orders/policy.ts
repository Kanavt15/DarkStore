import { orders, type Database } from '@darkstore/db';
import { eq } from 'drizzle-orm';
import type { Request } from 'express';
import { HttpError } from '../../platform/errors';
import { currentUser } from '../../platform/routes';
import type { AuthUser } from '../auth/access-tokens';
import type { Order } from './transitions';

/**
 * Who may see an order. HTTP routes and socket rooms must both ask this.
 * Pickers are added when orders can be assigned to them.
 */
export function canViewOrder(
  user: AuthUser,
  order: Pick<Order, 'customerId' | 'storeId'>,
): boolean {
  switch (user.role) {
    case 'CUSTOMER':
      return order.customerId === user.id;
    case 'MANAGER':
      return order.storeId === user.storeId;
    case 'PICKER':
      return false;
  }
}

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
