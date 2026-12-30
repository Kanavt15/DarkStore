import {
  inventory,
  orderItems,
  reservations,
  stockMovements,
  type Transaction,
} from '@darkstore/db';
import { and, asc, eq, gt, inArray, sql } from 'drizzle-orm';

/*
 * All changes to stock go through here. Each function locks its inventory rows in
 * product order, so two transactions can never hold rows the other is waiting for.
 * Callers that act for an order must already hold its row lock.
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

interface PackedLine {
  productId: string;
  pickedQty: number;
  missingQty: number;
}

/**
 * Takes a packed order's units off the books. Missing units go too, because the
 * shelf turned out not to have them. Units on hand and units reserved fall
 * together, so what other customers can buy does not change.
 */
export async function consumeStock(
  tx: Transaction,
  order: OrderRef,
  lines: PackedLine[],
  actorId: string,
): Promise<void> {
  const committed = and(eq(reservations.orderId, order.id), eq(reservations.status, 'COMMITTED'));
  const held = await tx
    .select({ productId: reservations.productId, qty: reservations.qty })
    .from(reservations)
    .innerJoin(inventory, sameProduct)
    .where(committed)
    .orderBy(asc(inventory.productId))
    .for('update', { of: inventory });

  const heldQty = new Map(held.map(({ productId, qty }) => [productId, qty]));
  const isComplete =
    held.length === lines.length &&
    lines.every((line) => heldQty.get(line.productId) === line.pickedQty + line.missingQty);
  if (!isComplete) throw new Error(`Order ${order.id} was packed with the wrong stock reserved`);

  await tx
    .update(inventory)
    .set({
      onHand: sql`${inventory.onHand} - ${reservations.qty}`,
      reserved: sql`${inventory.reserved} - ${reservations.qty}`,
    })
    .from(reservations)
    .where(and(committed, sameProduct));
  await tx.update(reservations).set({ status: 'CONSUMED' }).where(committed);

  const movement = (productId: string, qty: number, reason: 'PICK' | 'PICK_MISSING') => ({
    storeId: order.storeId,
    productId,
    deltaOnHand: -qty,
    deltaReserved: -qty,
    reason,
    orderId: order.id,
    actorId,
  });
  await tx
    .insert(stockMovements)
    .values(
      lines.flatMap(({ productId, pickedQty, missingQty }) => [
        ...(pickedQty > 0 ? [movement(productId, pickedQty, 'PICK')] : []),
        ...(missingQty > 0 ? [movement(productId, missingQty, 'PICK_MISSING')] : []),
      ]),
    );
}

/** Puts what was packed back on sale, for an order cancelled before it left. */
export async function returnToShelf(tx: Transaction, order: OrderRef): Promise<void> {
  const packed = and(eq(orderItems.orderId, order.id), gt(orderItems.pickedQty, 0));
  const stored = and(
    eq(inventory.storeId, order.storeId),
    eq(inventory.productId, orderItems.productId),
  );
  const lines = await tx
    .select({ productId: orderItems.productId, qty: orderItems.pickedQty })
    .from(orderItems)
    .innerJoin(inventory, stored)
    .where(packed)
    .orderBy(asc(inventory.productId))
    .for('update', { of: inventory });

  await tx
    .update(inventory)
    .set({ onHand: sql`${inventory.onHand} + ${orderItems.pickedQty}` })
    .from(orderItems)
    .where(and(packed, stored));
  await tx.insert(stockMovements).values(
    lines.map(({ productId, qty }) => ({
      storeId: order.storeId,
      productId,
      deltaOnHand: qty,
      deltaReserved: 0,
      reason: 'RETURN_TO_SHELF' as const,
      orderId: order.id,
    })),
  );
}

/** Adds units that arrived. False if the store does not stock one of the products. */
export async function addDelivery(
  tx: Transaction,
  delivery: { id: string; storeId: string; managerId: string },
  items: { productId: string; qty: number }[],
): Promise<boolean> {
  const { id: restockId, storeId, managerId: actorId } = delivery;
  const productIds = items.map((item) => item.productId);
  const stored = and(eq(inventory.storeId, storeId), inArray(inventory.productId, productIds));
  const found = await tx
    .select({ productId: inventory.productId })
    .from(inventory)
    .where(stored)
    .orderBy(asc(inventory.productId))
    .for('update');
  if (found.length < items.length) return false;

  await tx.insert(stockMovements).values(
    items.map(({ productId, qty }) => ({
      storeId,
      productId,
      deltaOnHand: qty,
      deltaReserved: 0,
      reason: 'RESTOCK' as const,
      restockId,
      actorId,
    })),
  );
  await tx
    .update(inventory)
    .set({ onHand: sql`${inventory.onHand} + ${stockMovements.deltaOnHand}` })
    .from(stockMovements)
    .where(
      and(
        eq(stockMovements.restockId, restockId),
        eq(stockMovements.productId, inventory.productId),
        stored,
      ),
    );
  return true;
}
