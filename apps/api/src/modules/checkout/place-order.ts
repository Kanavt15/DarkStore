import { createHash } from 'node:crypto';
import type { CheckoutRequest } from '@darkstore/contracts';
import {
  cartItems,
  idempotencyKeys,
  orderItems,
  payments,
  products,
  users,
  type Database,
} from '@darkstore/db';
import { and, asc, eq } from 'drizzle-orm';
import { HttpError } from '../../platform/errors';
import { customerStoreId } from '../catalog/store';
import { reserveStock } from '../inventory/stock';
import { createOrder } from '../orders/transitions';
import type { PaymentProvider } from '../payments/provider';
import { priceLines } from './pricing';

const hashRequest = ({ address, expectedTotalPaise }: CheckoutRequest) =>
  createHash('sha256')
    .update(
      JSON.stringify([
        address.name,
        address.phone,
        address.line1,
        address.pincode,
        expectedTotalPaise,
      ]),
    )
    .digest('hex');

/**
 * Turns the cart into an order with its stock reserved, in one transaction.
 * Either all of it happens or none of it does. Repeating a request with the
 * same key returns the order it made the first time.
 */
export async function placeOrder(
  db: Database,
  input: {
    customerId: string;
    idempotencyKey: string;
    request: CheckoutRequest;
    provider: PaymentProvider['name'];
    reservationTtlSeconds: number;
    /** For orders of the rush hour demo, which must not count as demand. */
    isSimulated?: boolean;
  },
): Promise<{ orderId: string; isReplay: boolean }> {
  const { customerId, idempotencyKey, request } = input;
  const requestHash = hashRequest(request);

  return db.transaction(async (tx) => {
    // One checkout at a time per customer: repeats of a request wait here for the first,
    // and two tabs cannot turn the same cart into two orders.
    await tx
      .select({ id: users.id })
      .from(users)
      .where(eq(users.id, customerId))
      .for('no key update');

    const [previous] = await tx
      .select()
      .from(idempotencyKeys)
      .where(and(eq(idempotencyKeys.userId, customerId), eq(idempotencyKeys.key, idempotencyKey)));
    if (previous) {
      if (previous.requestHash !== requestHash) {
        throw new HttpError(
          422,
          'IDEMPOTENCY_KEY_REUSED',
          'This checkout was already used for a different order',
          { orderId: previous.orderId },
        );
      }
      return { orderId: previous.orderId, isReplay: true };
    }

    const lines = await tx
      .select({
        productId: products.id,
        name: products.name,
        unit: products.unit,
        pricePaise: products.pricePaise,
        isActive: products.isActive,
        qty: cartItems.qty,
      })
      .from(cartItems)
      .innerJoin(products, eq(products.id, cartItems.productId))
      .where(eq(cartItems.userId, customerId))
      .orderBy(asc(cartItems.addedAt), asc(products.sku));
    if (lines.length === 0) throw new HttpError(409, 'CART_EMPTY', 'Your cart is empty');

    const outOfStock = (items: { productId: string; name: string; available: number }[]) =>
      new HttpError(409, 'OUT_OF_STOCK', 'Some items are no longer available in that quantity', {
        items,
      });
    const withdrawn = lines.filter((line) => !line.isActive);
    if (withdrawn.length > 0) {
      throw outOfStock(withdrawn.map(({ productId, name }) => ({ productId, name, available: 0 })));
    }

    const price = priceLines(lines);
    if (price.totalPaise !== request.expectedTotalPaise) {
      throw new HttpError(409, 'PRICE_CHANGED', 'The total has changed. Check it and try again.', {
        totalPaise: price.totalPaise,
      });
    }

    const order = await createOrder(
      tx,
      {
        ...price,
        customerId,
        storeId: await customerStoreId(tx),
        deliveryAddress: request.address,
        isSimulated: input.isSimulated,
        reservationExpiresAt: new Date(Date.now() + input.reservationTtlSeconds * 1000),
      },
      { type: 'CUSTOMER', id: customerId },
    );
    await tx.insert(orderItems).values(
      lines.map(({ productId, name, unit, pricePaise, qty }, position) => ({
        orderId: order.id,
        productId,
        position,
        name,
        unit,
        unitPricePaise: pricePaise,
        qty,
      })),
    );
    await tx
      .insert(payments)
      .values({ orderId: order.id, provider: input.provider, amountPaise: price.totalPaise });
    await tx
      .insert(idempotencyKeys)
      .values({ userId: customerId, key: idempotencyKey, requestHash, orderId: order.id });
    await tx.delete(cartItems).where(eq(cartItems.userId, customerId));

    // Last, because popular products are where customers queue for the same row lock.
    const shortages = await reserveStock(tx, order, 'HELD');
    if (shortages.length > 0) throw outOfStock(shortages);

    return { orderId: order.id, isReplay: false };
  });
}
