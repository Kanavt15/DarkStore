import type { DeliveryAddress } from '@darkstore/contracts';
import { cartItems, inventory, products, rushHours, users, type Database } from '@darkstore/db';
import { and, eq, gt, gte, sql } from 'drizzle-orm';
import type { Logger } from 'pino';
import { HttpError } from '../../platform/errors';
import { placeOrder } from '../checkout/place-order';
import { priceLines } from '../checkout/pricing';
import { receiveWebhook } from '../payments/apply-event';
import { openPaymentSession } from '../payments/session';
import type { PaymentSetup } from '../payments/setup';
import { byAge, simulatedPeople } from './people';

const MOST_PRODUCTS = 5;
const MOST_UNITS = 2;

const ADDRESS: DeliveryAddress = {
  name: 'Simulated customer',
  phone: '9000000000',
  line1: 'Rush hour demo, no real delivery',
  pincode: '560038',
};

export interface RushHourDeps {
  db: Database;
  payments: PaymentSetup;
  logger: Logger;
  config: { RESERVATION_TTL_SECONDS: number };
  /** From 0 up to 1. Tests pass their own, so that they decide what happens. */
  random?: () => number;
}

/**
 * Orders that should be in by now: slow at first, busiest halfway, and slow again. Rounded
 * up, so that the last one comes in before the end and not on it, when it would be too late.
 */
export function ordersDue(plan: { total: number; elapsed: number; duration: number }): number {
  const progress = Math.min(1, Math.max(0, plan.elapsed / plan.duration));
  return Math.max(0, Math.ceil((plan.total * (1 - Math.cos(Math.PI * progress))) / 2 - 1e-9));
}

/** Sends in the orders that have become due. Returns how many were placed and paid. */
export async function sendShoppers(deps: RushHourDeps, now: number): Promise<number> {
  const { db, logger } = deps;
  const running = await db
    .select()
    .from(rushHours)
    .where(gt(rushHours.endsAt, new Date(now)));

  let placed = 0;
  for (const rush of running) {
    const started = rush.startedAt.getTime();
    const due = ordersDue({
      total: rush.plannedOrders,
      elapsed: now - started,
      duration: rush.endsAt.getTime() - started,
    });
    if (due <= rush.sentOrders) continue;
    // Counted first. A crash then costs the demo an order, and never doubles one.
    const [claimed] = await db
      .update(rushHours)
      .set({ sentOrders: due })
      .where(and(eq(rushHours.id, rush.id), eq(rushHours.sentOrders, rush.sentOrders)))
      .returning();
    if (!claimed) continue;

    const shoppers = await db
      .select({ id: users.id })
      .from(users)
      .where(simulatedPeople('CUSTOMER', rush.storeId))
      .orderBy(...byAge);
    for (let number = rush.sentOrders; number < due; number++) {
      const shopper = shoppers[number % shoppers.length]!;
      try {
        await buy(deps, shopper.id, rush.storeId, `rush-${rush.id}-${number}`);
        placed++;
      } catch (error) {
        // Sold out, most likely, which is part of a rush.
        if (!(error instanceof HttpError)) throw error;
        logger.info({ code: error.code }, 'A simulated customer left without an order');
      }
    }
  }
  return placed;
}

/** Fills a cart, checks out and pays, through the same code as a real customer. */
async function buy(
  { db, payments, logger, config, random = Math.random }: RushHourDeps,
  customerId: string,
  storeId: string,
  idempotencyKey: string,
): Promise<void> {
  const upTo = (most: number) => 1 + Math.floor(random() * most);
  const chosen = await db
    .select({ productId: products.id, pricePaise: products.pricePaise })
    .from(products)
    .innerJoin(inventory, eq(inventory.productId, products.id))
    .where(
      and(
        eq(inventory.storeId, storeId),
        eq(products.isActive, true),
        gte(sql`${inventory.onHand} - ${inventory.reserved}`, MOST_UNITS),
      ),
    )
    .orderBy(sql`random()`)
    .limit(upTo(MOST_PRODUCTS));
  const lines = chosen.map((product) => ({ ...product, qty: upTo(MOST_UNITS) }));
  if (lines.length === 0) throw new HttpError(409, 'CART_EMPTY', 'Everything is sold out');

  await db.transaction(async (tx) => {
    await tx.delete(cartItems).where(eq(cartItems.userId, customerId));
    await tx
      .insert(cartItems)
      .values(lines.map(({ productId, qty }) => ({ userId: customerId, productId, qty })));
  });
  // Simulated orders must never reach a real payment provider, whichever is in use.
  const { orderId } = await placeOrder(db, {
    customerId,
    idempotencyKey,
    request: { address: ADDRESS, expectedTotalPaise: priceLines(lines).totalPaise },
    provider: 'MOCK',
    reservationTtlSeconds: config.RESERVATION_TTL_SECONDS,
    isSimulated: true,
  });
  const { providers, mock } = payments;
  const session = await openPaymentSession({ db, providers, logger }, orderId);
  const { webhook } = mock.pay(session.providerOrderId, 'success');
  await receiveWebhook({ db, logger }, 'MOCK', mock.readWebhook(webhook.body, webhook.headers));
}
