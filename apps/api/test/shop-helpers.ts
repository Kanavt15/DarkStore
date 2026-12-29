import { randomUUID } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import type { CheckoutResponse, DeliveryAddress, OrderDetail } from '@darkstore/contracts';
import {
  cartItems,
  inventory,
  orders,
  products,
  reservations,
  stockMovements,
  users,
} from '@darkstore/db';
import { eq, inArray, sql } from 'drizzle-orm';
import { expect } from 'vitest';
import { ACCESS_COOKIE } from '../src/modules/auth/cookies';
import type { TestApp } from './helpers';

export const ADDRESS: DeliveryAddress = {
  name: 'Asha Rao',
  phone: '9876543210',
  line1: '12, 100 Feet Road',
  pincode: '560038',
};

export interface ErrorBody {
  error: { code: string; details?: Record<string, unknown> };
}

/** Talks to the app over a real socket, which many simultaneous requests need. */
export async function openShop(api: TestApp) {
  const server = api.app.listen(0);
  await new Promise((resolve) => server.once('listening', resolve));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

  async function call(
    method: string,
    path: string,
    options: { cookie?: string; body?: unknown; headers?: Record<string, string> } = {},
  ) {
    const isRaw = Buffer.isBuffer(options.body);
    const response = await fetch(base + path, {
      method,
      headers: {
        'content-type': 'application/json',
        ...(options.cookie ? { cookie: options.cookie } : {}),
        ...options.headers,
      },
      body: isRaw
        ? new Uint8Array(options.body as Buffer)
        : options.body === undefined
          ? undefined
          : JSON.stringify(options.body),
    });
    const text = await response.text();
    return {
      status: response.status,
      headers: response.headers,
      body: (text ? JSON.parse(text) : undefined) as unknown,
    };
  }

  /** New customers with signed-in cookies. They share a fake hash because none logs in. */
  async function customers(count: number) {
    const rows = await api.db
      .insert(users)
      .values(
        Array.from({ length: count }, () => ({
          email: `${randomUUID()}@buyers.test`,
          passwordHash: 'unused',
          name: 'Buyer',
          role: 'CUSTOMER' as const,
        })),
      )
      .returning({ id: users.id });
    return Promise.all(
      rows.map(async ({ id }) => {
        const token = await api.accessTokens.issue({ id, role: 'CUSTOMER', storeId: null });
        return { id, cookie: `${ACCESS_COOKIE}=${token}` };
      }),
    );
  }
  type Customer = Awaited<ReturnType<typeof customers>>[number];

  /** New staff of a store, by default the seeded one. */
  async function staff(role: 'PICKER' | 'MANAGER', storeId = api.storeId) {
    const [user] = await api.db
      .insert(users)
      .values({
        email: `${randomUUID()}@staff.test`,
        passwordHash: 'unused',
        name: 'Staff',
        role,
        storeId,
      })
      .returning({ id: users.id });
    const token = await api.accessTokens.issue({ id: user!.id, role, storeId });
    return { id: user!.id, cookie: `${ACCESS_COOKIE}=${token}` };
  }

  const unused = await api.db
    .select({ id: inventory.productId, onHand: inventory.onHand })
    .from(inventory);

  /** Products no other test has used, set to a known price and stock. */
  async function productsWithStock(
    stock: number[],
    pricePaise = 20_000,
  ): Promise<{ id: string; pricePaise: number }[]> {
    const taken = unused.splice(0, stock.length);
    for (const [index, { id, onHand }] of taken.entries()) {
      const wanted = stock[index]!;
      await api.db.update(products).set({ pricePaise }).where(eq(products.id, id));
      if (wanted === onHand) continue;
      await api.db.update(inventory).set({ onHand: wanted }).where(eq(inventory.productId, id));
      await api.db.insert(stockMovements).values({
        storeId: api.storeId,
        productId: id,
        deltaOnHand: wanted - onHand,
        deltaReserved: 0,
        reason: 'ADJUSTMENT',
      });
    }
    return taken.map(({ id }) => ({ id, pricePaise }));
  }

  const fillCarts = (buyers: Customer[], lines: { id: string; qty: number }[]) =>
    api.db
      .insert(cartItems)
      .values(
        buyers.flatMap((buyer) =>
          lines.map(({ id, qty }) => ({ userId: buyer.id, productId: id, qty })),
        ),
      );

  const checkout = (
    buyer: Customer,
    expectedTotalPaise: number,
    options: { key?: string; address?: DeliveryAddress } = {},
  ) =>
    call('POST', '/api/checkout', {
      cookie: buyer.cookie,
      headers: { 'idempotency-key': options.key ?? randomUUID() },
      body: { address: options.address ?? ADDRESS, expectedTotalPaise },
    });

  const getOrder = async (buyer: Customer, orderId: string) => {
    const response = await call('GET', `/api/orders/${orderId}`, { cookie: buyer.cookie });
    expect(response.status).toBe(200);
    return response.body as OrderDetail;
  };

  /** Delivers a webhook the way the gateway would, over HTTP. */
  const deliver = (webhook: { body: Buffer; headers: Record<string, string> }) =>
    call('POST', '/api/webhooks/mock', { body: webhook.body, headers: webhook.headers });

  return {
    call,
    customers,
    staff,
    productsWithStock,
    fillCarts,
    checkout,
    getOrder,

    /** A customer with an unpaid order for one product. */
    async unpaidOrder(stock = 10, qty = 1) {
      const [product] = await productsWithStock([stock]);
      const [buyer] = await customers(1);
      await fillCarts([buyer!], [{ id: product!.id, qty }]);
      const response = await checkout(buyer!, 20_000 * qty);
      expect(response.status).toBe(201);
      const { orderId, payment } = response.body as CheckoutResponse;
      return {
        buyer: buyer!,
        productId: product!.id,
        orderId,
        providerOrderId: payment.providerOrderId,
      };
    },

    /** A customer with a paid order for one product per given quantity, at 200 rupees a unit. */
    async paidOrder(quantities: number[], stock = 10) {
      const products = await productsWithStock(quantities.map(() => stock));
      const [buyer] = await customers(1);
      const lines = products.map(({ id }, index) => ({ id, qty: quantities[index]! }));
      await fillCarts([buyer!], lines);
      const units = quantities.reduce((total, qty) => total + qty, 0);
      const response = await checkout(buyer!, 20_000 * units);
      expect(response.status).toBe(201);
      const { orderId, payment } = response.body as CheckoutResponse;
      await deliver(api.payments.mock.pay(payment.providerOrderId, 'success').webhook);
      return { buyer: buyer!, orderId, productIds: products.map(({ id }) => id) };
    },

    deliver,

    /** Makes the hold on an order run out. */
    lapse: (...orderIds: string[]) =>
      api.db
        .update(orders)
        .set({ reservationExpiresAt: new Date(Date.now() - 1000) })
        .where(inArray(orders.id, orderIds)),

    stockOf: async (productId: string) => {
      const [row] = await api.db
        .select({ onHand: inventory.onHand, reserved: inventory.reserved })
        .from(inventory)
        .where(eq(inventory.productId, productId));
      return row!;
    },

    close: () =>
      new Promise<void>((resolve) => {
        server.close(() => resolve());
        server.closeAllConnections();
      }),
  };
}

export type Shop = Awaited<ReturnType<typeof openShop>>;

/**
 * Proves the books balance: for every product, inventory equals both the sum of
 * the ledger and the stock held by live reservations.
 */
export async function expectStockToBalance(api: TestApp) {
  const ledger = api.db
    .select({
      productId: stockMovements.productId,
      onHand: sql<number>`sum(${stockMovements.deltaOnHand})`.as('ledger_on_hand'),
      reserved: sql<number>`sum(${stockMovements.deltaReserved})`.as('ledger_reserved'),
    })
    .from(stockMovements)
    .groupBy(stockMovements.productId)
    .as('ledger');
  const held = api.db
    .select({
      productId: reservations.productId,
      qty: sql<number>`sum(${reservations.qty})`.as('held_qty'),
    })
    .from(reservations)
    .where(inArray(reservations.status, ['HELD', 'COMMITTED']))
    .groupBy(reservations.productId)
    .as('held');

  const wrong = await api.db
    .select({ productId: inventory.productId, onHand: inventory.onHand })
    .from(inventory)
    .leftJoin(ledger, eq(ledger.productId, inventory.productId))
    .leftJoin(held, eq(held.productId, inventory.productId)).where(sql`
      ${ledger.onHand} IS DISTINCT FROM ${inventory.onHand}
      OR ${ledger.reserved} IS DISTINCT FROM ${inventory.reserved}
      OR coalesce(${held.qty}, 0) <> ${inventory.reserved}
      OR ${inventory.reserved} > ${inventory.onHand}
      OR ${inventory.reserved} < 0`);
  expect(wrong).toEqual([]);
}
