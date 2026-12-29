import { randomUUID } from 'node:crypto';
import type { Cart, CheckoutResponse } from '@darkstore/contracts';
import {
  cartItems,
  idempotencyKeys,
  orderEvents,
  orderItems,
  orders,
  outbox,
  payments,
  products,
  reservations,
} from '@darkstore/db';
import { eq, inArray } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { CHECKOUTS_PER_MINUTE } from '../src/modules/orders/routes';
import { setUpPayments } from '../src/modules/payments/setup';
import { startTestApp, type TestApp } from './helpers';
import { ADDRESS, expectStockToBalance, openShop, type ErrorBody, type Shop } from './shop-helpers';

let api: TestApp;
let shop: Shop;
const createProviderOrder = vi.fn();

beforeAll(async () => {
  api = await startTestApp(
    {},
    {
      payments: (config) => {
        const setup = setUpPayments(config);
        const { active } = setup.providers;
        const original = active.createOrder.bind(active);
        // Slow enough that simultaneous requests overlap inside the provider call.
        active.createOrder = async (input) => {
          createProviderOrder(input.paymentId);
          await new Promise((resolve) => setTimeout(resolve, 50));
          return original(input);
        };
        return setup;
      },
    },
  );
  shop = await openShop(api);
});
afterEach(async () => {
  await expectStockToBalance(api);
  createProviderOrder.mockClear();
});
afterAll(async () => {
  await shop.close();
  await api.stop();
});

const codeOf = (response: { body: unknown }) => (response.body as ErrorBody).error.code;

describe('overselling', () => {
  it('gives 200 simultaneous buyers of 20 units exactly 20 reservations', async () => {
    const [product] = await shop.productsWithStock([20]);
    const buyers = await shop.customers(200);
    await shop.fillCarts(buyers, [{ id: product!.id, qty: 1 }]);

    const responses = await Promise.all(buyers.map((buyer) => shop.checkout(buyer, 20_000)));

    const accepted = responses.filter((response) => response.status === 201);
    const refused = responses.filter((response) => response.status !== 201);
    expect(accepted).toHaveLength(20);
    expect(refused).toHaveLength(180);
    expect(new Set(refused.map((response) => `${response.status} ${codeOf(response)}`))).toEqual(
      new Set(['409 OUT_OF_STOCK']),
    );

    const held = await api.db
      .select()
      .from(reservations)
      .where(eq(reservations.productId, product!.id));
    expect(held).toHaveLength(20);
    expect(held.every((row) => row.status === 'HELD' && row.qty === 1)).toBe(true);
    expect(await shop.stockOf(product!.id)).toEqual({ onHand: 20, reserved: 20 });

    // A refused buyer keeps their cart and leaves no half-made order behind.
    const buyerIds = buyers.map((buyer) => buyer.id);
    const placed = await api.db.select().from(orders).where(inArray(orders.customerId, buyerIds));
    const carts = await api.db.select().from(cartItems).where(inArray(cartItems.userId, buyerIds));
    expect(placed).toHaveLength(20);
    expect(carts).toHaveLength(180);
  }, 30_000);

  it('does not deadlock when carts list the same products in opposite orders', async () => {
    const stocked = await shop.productsWithStock([30, 30, 30, 30]);
    const buyers = await shop.customers(60);
    const lines = stocked.map(({ id }) => ({ id, qty: 1 }));
    await shop.fillCarts(
      buyers.filter((_, index) => index % 2 === 0),
      lines,
    );
    await shop.fillCarts(
      buyers.filter((_, index) => index % 2 === 1),
      [...lines].reverse(),
    );

    const responses = await Promise.all(buyers.map((buyer) => shop.checkout(buyer, 80_000)));
    const statuses = responses.map((response) => response.status);
    expect(statuses.filter((status) => status === 201)).toHaveLength(30);
    expect(statuses.filter((status) => status === 409)).toHaveLength(30);
    for (const { id } of stocked) {
      expect(await shop.stockOf(id)).toEqual({ onHand: 30, reserved: 30 });
    }
  }, 30_000);

  it('reserves nothing when any item is short, and names every short item', async () => {
    const [plenty, short, none] = await shop.productsWithStock([10, 2, 0]);
    const [buyer] = await shop.customers(1);
    await shop.fillCarts(
      [buyer!],
      [
        { id: plenty!.id, qty: 1 },
        { id: short!.id, qty: 3 },
        { id: none!.id, qty: 1 },
      ],
    );

    const response = await shop.checkout(buyer!, 100_000);
    expect(response.status).toBe(409);
    const { items } = (response.body as ErrorBody).error.details as {
      items: { productId: string; available: number }[];
    };
    expect(items).toHaveLength(2);
    expect(items).toContainEqual(expect.objectContaining({ productId: short!.id, available: 2 }));
    expect(items).toContainEqual(expect.objectContaining({ productId: none!.id, available: 0 }));
    expect((await shop.stockOf(plenty!.id)).reserved).toBe(0);
  });
});

describe('idempotency', () => {
  const oneItemCart = async (qty = 1) => {
    const [product] = await shop.productsWithStock([50]);
    const [buyer] = await shop.customers(1);
    await shop.fillCarts([buyer!], [{ id: product!.id, qty }]);
    return { buyer: buyer!, product: product! };
  };
  const ordersOf = (customerId: string) =>
    api.db
      .select()
      .from(orders)
      .innerJoin(payments, eq(payments.orderId, orders.id))
      .where(eq(orders.customerId, customerId));

  it('turns 10 identical simultaneous requests into 1 order and 1 payment', async () => {
    const { buyer, product } = await oneItemCart(2);
    const key = randomUUID();

    const responses = await Promise.all(
      Array.from({ length: 10 }, () => shop.checkout(buyer, 40_000, { key })),
    );

    expect(responses.map((response) => response.status)).toEqual(Array(10).fill(201));
    expect(new Set(responses.map((response) => JSON.stringify(response.body))).size).toBe(1);
    const replays = responses.filter((r) => r.headers.get('idempotency-replayed') === 'true');
    expect(replays).toHaveLength(9);
    expect(await ordersOf(buyer.id)).toHaveLength(1);
    expect(createProviderOrder).toHaveBeenCalledTimes(1);
    expect((await shop.stockOf(product.id)).reserved).toBe(2);
  });

  it('does the same for 10 requests one after another', async () => {
    const { buyer, product } = await oneItemCart();
    const key = randomUUID();
    const bodies = new Set<string>();
    for (let i = 0; i < 10; i++) {
      const response = await shop.checkout(buyer, 20_000, { key });
      expect(response.status).toBe(201);
      bodies.add(JSON.stringify(response.body));
    }
    expect(bodies.size).toBe(1);
    expect(await ordersOf(buyer.id)).toHaveLength(1);
    expect(createProviderOrder).toHaveBeenCalledTimes(1);
    expect((await shop.stockOf(product.id)).reserved).toBe(1);
  });

  it('does not let two tabs order the same cart twice', async () => {
    const { buyer } = await oneItemCart();
    const responses = await Promise.all([
      shop.checkout(buyer, 20_000),
      shop.checkout(buyer, 20_000),
    ]);
    expect(responses.map((response) => response.status).sort()).toEqual([201, 409]);
    expect(await ordersOf(buyer.id)).toHaveLength(1);
  });

  it('refuses a key that was used for a different request', async () => {
    const { buyer } = await oneItemCart();
    const key = randomUUID();
    const first = await shop.checkout(buyer, 20_000, { key });
    const second = await shop.checkout(buyer, 20_000, {
      key,
      address: { ...ADDRESS, pincode: '560001' },
    });
    expect(second.status).toBe(422);
    expect((second.body as ErrorBody).error).toMatchObject({
      code: 'IDEMPOTENCY_KEY_REUSED',
      details: { orderId: (first.body as CheckoutResponse).orderId },
    });
  });

  it('keeps keys separate between customers', async () => {
    const [product] = await shop.productsWithStock([50]);
    const buyers = await shop.customers(2);
    await shop.fillCarts(buyers, [{ id: product!.id, qty: 1 }]);
    const key = randomUUID();
    const [one, two] = await Promise.all(
      buyers.map((buyer) => shop.checkout(buyer, 20_000, { key })),
    );
    expect(one!.status).toBe(201);
    expect(two!.status).toBe(201);
    expect((one!.body as CheckoutResponse).orderId).not.toBe(
      (two!.body as CheckoutResponse).orderId,
    );
  });

  it('requires a usable key', async () => {
    const { buyer } = await oneItemCart();
    expect((await shop.checkout(buyer, 20_000, { key: 'short' })).status).toBe(400);
    const missing = await shop.call('POST', '/api/checkout', {
      cookie: buyer.cookie,
      body: { address: ADDRESS, expectedTotalPaise: 20_000 },
    });
    expect(missing.status).toBe(400);
  });

  it('lets the same key succeed after the provider was down', async () => {
    const { buyer } = await oneItemCart();
    const key = randomUUID();
    createProviderOrder.mockImplementationOnce(() => {
      throw new Error('provider is down');
    });
    const failed = await shop.checkout(buyer, 20_000, { key });
    expect(failed.status).toBe(503);
    const retried = await shop.checkout(buyer, 20_000, { key });
    expect(retried.status).toBe(201);
    expect(await ordersOf(buyer.id)).toHaveLength(1);
  });
});

describe('checkout', () => {
  it('prices on the server and refuses a total the customer did not see', async () => {
    const [product] = await shop.productsWithStock([5], 5_000);
    const [buyer] = await shop.customers(1);
    await shop.fillCarts([buyer!], [{ id: product!.id, qty: 1 }]);

    const cheat = await shop.checkout(buyer!, 1);
    expect(cheat.status).toBe(409);
    expect((cheat.body as ErrorBody).error).toMatchObject({
      code: 'PRICE_CHANGED',
      details: { totalPaise: 7_500 },
    });
    expect((await shop.checkout(buyer!, 7_500)).status).toBe(201);
  });

  it('saves the event, the history and the order together', async () => {
    const { orderId } = await shop.unpaidOrder();
    const events = await api.db.select().from(orderEvents).where(eq(orderEvents.orderId, orderId));
    const messages = await api.db.select().from(outbox).where(eq(outbox.aggregateId, orderId));
    expect(events).toMatchObject([{ version: 1, fromStatus: null, toStatus: 'PENDING_PAYMENT' }]);
    expect(messages).toMatchObject([
      { publishedAt: null, payload: { orderId, version: 1, status: 'PENDING_PAYMENT' } },
    ]);
  });

  it('keeps an order unchanged when the product changes later', async () => {
    const { buyer, orderId, productId } = await shop.unpaidOrder();
    await api.db
      .update(products)
      .set({ name: 'Renamed', pricePaise: 99_900 })
      .where(eq(products.id, productId));
    const order = await shop.getOrder(buyer, orderId);
    expect(order.items[0]).toMatchObject({ unitPricePaise: 20_000 });
    expect(order.items[0]!.name).not.toBe('Renamed');
    expect(order.totalPaise).toBe(20_000);
  });

  it('refuses an empty cart, a withdrawn product and a bad address', async () => {
    const [product] = await shop.productsWithStock([5]);
    const [buyer] = await shop.customers(1);
    expect(codeOf(await shop.checkout(buyer!, 20_000))).toBe('CART_EMPTY');

    await shop.fillCarts([buyer!], [{ id: product!.id, qty: 1 }]);
    const badAddress = await shop.checkout(buyer!, 20_000, {
      address: { ...ADDRESS, phone: '123' },
    });
    expect(badAddress.status).toBe(400);

    await api.db.update(products).set({ isActive: false }).where(eq(products.id, product!.id));
    expect(codeOf(await shop.checkout(buyer!, 20_000))).toBe('OUT_OF_STOCK');
    const keys = await api.db
      .select()
      .from(idempotencyKeys)
      .where(eq(idempotencyKeys.userId, buyer!.id));
    expect(keys).toEqual([]);
  });

  it('limits how often one customer can try', async () => {
    const [buyer, other] = await shop.customers(2);
    const responses = await Promise.all(
      Array.from({ length: CHECKOUTS_PER_MINUTE + 5 }, () => shop.checkout(buyer!, 100)),
    );
    expect(responses.filter((response) => response.status === 429)).toHaveLength(5);
    expect((await shop.checkout(other!, 100)).status).toBe(409);
  });
});

describe('cart', () => {
  const setQty = (cookie: string, productId: string, qty: unknown) =>
    shop.call('PUT', `/api/cart/items/${productId}`, { cookie, body: { qty } });

  it('adds, changes and removes items, charging delivery only on small orders', async () => {
    const [product] = await shop.productsWithStock([50], 10_000);
    const [buyer] = await shop.customers(1);
    const { cookie } = buyer!;

    const one = (await setQty(cookie, product!.id, 1)).body as Cart;
    expect(one).toMatchObject({
      subtotalPaise: 10_000,
      deliveryFeePaise: 2_500,
      totalPaise: 12_500,
    });
    const two = (await setQty(cookie, product!.id, 2)).body as Cart;
    expect(two).toMatchObject({ subtotalPaise: 20_000, deliveryFeePaise: 0, totalPaise: 20_000 });
    expect(two.lines).toMatchObject([{ qty: 2, lineTotalPaise: 20_000, maxQty: 20 }]);
    const none = (await setQty(cookie, product!.id, 0)).body as Cart;
    expect(none).toMatchObject({ lines: [], totalPaise: 0 });
  });

  it('keeps items in the order they were added, also on the order made from it', async () => {
    const products = await shop.productsWithStock([50, 50, 50]);
    const added = [products[2]!.id, products[0]!.id, products[1]!.id];
    const [buyer] = await shop.customers(1);
    for (const id of added) await setQty(buyer!.cookie, id, 1);
    // A different quantity does not make it a new item.
    const cart = (await setQty(buyer!.cookie, added[0]!, 2)).body as Cart;
    expect(cart.lines.map((line) => line.id)).toEqual(added);

    const { orderId } = (await shop.checkout(buyer!, 80_000)).body as CheckoutResponse;
    const items = await api.db
      .select({ productId: orderItems.productId, position: orderItems.position })
      .from(orderItems)
      .where(eq(orderItems.orderId, orderId))
      .orderBy(orderItems.position);
    expect(items).toEqual(added.map((productId, position) => ({ productId, position })));
  });

  it('refuses impossible quantities and unknown products', async () => {
    const [product] = await shop.productsWithStock([50]);
    const [buyer] = await shop.customers(1);
    for (const qty of [-1, 21, 1.5, '2', null]) {
      expect((await setQty(buyer!.cookie, product!.id, qty)).status, String(qty)).toBe(400);
    }
    expect((await setQty(buyer!.cookie, randomUUID(), 1)).status).toBe(404);
    expect((await setQty(buyer!.cookie, 'not-an-id', 1)).status).toBe(404);
  });

  it('belongs to one customer', async () => {
    const [product] = await shop.productsWithStock([50]);
    const [mine, theirs] = await shop.customers(2);
    await setQty(mine!.cookie, product!.id, 3);
    const other = await shop.call('GET', '/api/cart', { cookie: theirs!.cookie });
    expect((other.body as Cart).lines).toEqual([]);
  });
});
