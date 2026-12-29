import type { Cell, OrderStatus, Walk } from '@darkstore/contracts';
import {
  inventory,
  orderItems,
  orders,
  pickBatches,
  shelves,
  stores,
  users,
  type Database,
} from '@darkstore/db';
import { remainingWalk } from '@darkstore/routing';
import { and, asc, eq, inArray, type SQL } from 'drizzle-orm';

export interface TripItem {
  id: string;
  orderId: string;
  name: string;
  unit: string;
  shelfCode: string;
  cell: Cell;
  qty: number;
  pickedQty: number;
  missingQty: number;
  resolvedAt: Date | null;
}

export interface TripOrder {
  id: string;
  /** Place on the trip, from 1. It stays the same when other orders are packed or called off. */
  bag: number;
  status: OrderStatus;
  promisedAt: Date;
  items: TripItem[];
}

export interface Trip {
  id: string;
  pickerName: string;
  distance: number | null;
  cartOrderDistance: number | null;
  /** Every order the trip began with. */
  orders: TripOrder[];
  /** What is on the orders still being picked, in the order to visit it. */
  items: TripItem[];
  walk: Walk;
}

/** Reads trips with everything on them, for the picker's own screen and the manager's. */
export async function loadTrips(db: Database, which: SQL | undefined): Promise<Trip[]> {
  const batches = await db
    .select({ batch: pickBatches, pickerName: users.name, layout: stores.layout })
    .from(pickBatches)
    .innerJoin(users, eq(users.id, pickBatches.pickerId))
    .innerJoin(stores, eq(stores.id, pickBatches.storeId))
    .where(which)
    .orderBy(asc(pickBatches.createdAt), asc(pickBatches.id));
  if (batches.length === 0) return [];

  const lines = await db
    .select({
      batchId: orders.batchId,
      status: orders.status,
      promisedAt: orders.promisedAt,
      cell: { x: shelves.accessX, y: shelves.accessY },
      item: {
        id: orderItems.id,
        orderId: orderItems.orderId,
        name: orderItems.name,
        unit: orderItems.unit,
        shelfCode: shelves.code,
        qty: orderItems.qty,
        pickedQty: orderItems.pickedQty,
        missingQty: orderItems.missingQty,
        resolvedAt: orderItems.resolvedAt,
      },
    })
    .from(orders)
    .innerJoin(orderItems, eq(orderItems.orderId, orders.id))
    .innerJoin(
      inventory,
      and(eq(inventory.storeId, orders.storeId), eq(inventory.productId, orderItems.productId)),
    )
    .innerJoin(shelves, eq(shelves.id, inventory.shelfId))
    .where(
      inArray(
        orders.batchId,
        batches.map(({ batch }) => batch.id),
      ),
    )
    // Oldest order first, which is what bags are numbered by.
    .orderBy(asc(orders.paidAt), asc(orders.id), asc(shelves.code), asc(orderItems.position));

  return batches.map(({ batch, pickerName, layout }) => {
    const tripOrders = new Map<string, TripOrder>();
    for (const { batchId, status, promisedAt, cell, item } of lines) {
      if (batchId !== batch.id) continue;
      const order: TripOrder = tripOrders.get(item.orderId) ?? {
        id: item.orderId,
        bag: tripOrders.size + 1,
        status,
        promisedAt: promisedAt!,
        items: [],
      };
      order.items.push({ ...item, cell });
      tripOrders.set(order.id, order);
    }

    const all = [...tripOrders.values()];
    const route = (batch.route ?? []).flatMap((stop) => stop.itemIds);
    // Trips from before routes were planned have none, and stay sorted by shelf.
    const items = all
      .filter((order) => order.status === 'PICKING')
      .flatMap((order) => order.items)
      .sort((a, b) => route.indexOf(a.id) - route.indexOf(b.id));

    return {
      id: batch.id,
      pickerName,
      distance: batch.distance,
      cartOrderDistance: batch.cartOrderDistance,
      orders: all,
      items,
      walk: walkAhead(
        layout,
        batch.createdAt,
        items,
        all.flatMap((order) => order.items),
      ),
    };
  });
}

/**
 * Where the picker probably is, going by the last item they answered for. That item may
 * be on an order that has been packed or called off since.
 */
function walkAhead(
  layout: Parameters<typeof remainingWalk>[0],
  startedAt: Date,
  route: TripItem[],
  everything: TripItem[],
): Walk {
  let since = startedAt;
  let from: Cell | undefined;
  for (const { resolvedAt, cell } of everything) {
    if (resolvedAt && resolvedAt >= since) {
      since = resolvedAt;
      from = cell;
    }
  }
  const stops = route.filter((item) => !item.resolvedAt).map((item) => item.cell);
  return { ...remainingWalk(layout, { from, stops }), since: since.toISOString() };
}
