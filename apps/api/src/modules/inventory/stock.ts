import {
  inventory,
  orderItems,
  reservations,
  stockMovements,
  type Transaction,
} from '@darkstore/db';
import { and, asc, eq, inArray, sql } from 'drizzle-orm';

/*
 * All changes to reserved stock go through here. Each function locks its
 * inventory rows in product order, so two orders can never hold rows the other
 * is waiting for. Callers must already hold the order's row lock.
 */

interface OrderRef {
  id: string;
  storeId: string;
}

export interface Shortage {
  productId: string;
  name: string;
  requested: number;
  available: number;
}

const ACTIVE = ['HELD', 'COMMITTED'] as const;

const sameProduct = and(
  eq(inventory.storeId, reservations.storeId),
  eq(inventory.productId, reservations.productId),
);

/**
 * Sets aside everything in the order, or nothing: if any item is short, all
 * shortages are returned and no stock is touched.
 */
export async function reserveStock(
  tx: Transaction,
  order: OrderRef,
  status: 'HELD' | 'COMMITTED',
): Promise<Shortage[]> {
  const lines = await tx
    .select({
      productId: orderItems.productId,
      name: orderItems.name,
      requested: orderItems.qty,
      available: sql<number>`${inventory.onHand} - ${inventory.reserved}`,
    })
    .from(orderItems)
    .innerJoin(
      inventory,
      and(eq(inventory.productId, orderItems.productId), eq(inventory.storeId, order.storeId)),
    )
    .where(eq(orderItems.orderId, order.id))
    .orderBy(asc(inventory.productId))
    .for('update', { of: inventory });

  const shortages = lines.filter((line) => line.available < line.requested);
  if (shortages.length > 0) return shortages;

  await tx
    .insert(reservations)
    .values(
      lines.map(({ productId, requested }) => ({
        orderId: order.id,
        storeId: order.storeId,
        productId,
        qty: requested,
        status,
      })),
    )
    // An expired order that is paid late takes its old reservations back.
    .onConflictDoUpdate({
      target: [reservations.orderId, reservations.productId],
      set: { status },
      setWhere: eq(reservations.status, 'RELEASED'),
    });
  await tx
    .update(inventory)
    .set({ reserved: sql`${inventory.reserved} + ${reservations.qty}` })
    .from(reservations)
    .where(and(eq(reservations.orderId, order.id), sameProduct));
  await tx.insert(stockMovements).values(
    lines.map(({ productId, requested }) => ({
      storeId: order.storeId,
      productId,
      deltaOnHand: 0,
      deltaReserved: requested,
      reason: 'RESERVE' as const,
      orderId: order.id,
    })),
  );
  return [];
}

/** Turns a temporary hold into a paid one. The amounts do not change. */
export async function commitReservations(tx: Transaction, orderId: string): Promise<void> {
  await tx
    .update(reservations)
    .set({ status: 'COMMITTED' })
    .where(and(eq(reservations.orderId, orderId), eq(reservations.status, 'HELD')));
}

/** Gives back whatever the order still holds. Calling it twice releases once. */
export async function releaseStock(tx: Transaction, order: OrderRef): Promise<void> {
  const active = and(eq(reservations.orderId, order.id), inArray(reservations.status, ACTIVE));
  const held = await tx
    .select({ productId: reservations.productId, qty: reservations.qty })
    .from(reservations)
    .innerJoin(inventory, sameProduct)
    .where(active)
    .orderBy(asc(inventory.productId))
    .for('update', { of: inventory });
  if (held.length === 0) return;

  await tx
    .update(inventory)
    .set({ reserved: sql`${inventory.reserved} - ${reservations.qty}` })
    .from(reservations)
    .where(and(active, sameProduct));
  await tx.update(reservations).set({ status: 'RELEASED' }).where(active);
  await tx.insert(stockMovements).values(
    held.map(({ productId, qty }) => ({
      storeId: order.storeId,
      productId,
      deltaOnHand: 0,
      deltaReserved: -qty,
      reason: 'RELEASE' as const,
      orderId: order.id,
    })),
  );
}
