import { RUSH_HOUR, type ManagerOverview } from '@darkstore/contracts';
import {
  orderItems,
  orders,
  outbox,
  payments,
  pickBatches,
  putBacks,
  hourlyDemand,
  refunds,
  rushHours,
  stores,
  users,
} from '@darkstore/db';
import { count, eq, gt, isNotNull, sql } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { demandConsumer } from '../src/modules/events/demand';
import { storeEventSchema } from '../src/modules/events/outbox';
import { createRazorpayProvider } from '../src/modules/payments/razorpay';
import { paymentProviders } from '../src/modules/payments/provider';
import { sendDueRefunds } from '../src/modules/payments/refund-sweep';
import { setUpPayments } from '../src/modules/payments/setup';
import { movePickers, readyAt } from '../src/modules/rush-hour/pickers';
import { ordersDue, sendShoppers, type RushHourDeps } from '../src/modules/rush-hour/shoppers';
import { simulateRushHour } from '../src/modules/rush-hour/sweep';
import { startTestApp, type TestApp } from './helpers';
import type { Staff } from './picker-helpers';
import { expectStockToBalance, openShop, type Shop } from './shop-helpers';

let api: TestApp;
let shop: Shop;
let manager: Staff;
/** Everyone buys two units of three products, and nothing is ever missing. */
let deps: RushHourDeps;
// Each test needs a store with no rush hour behind it.
beforeEach(async () => {
  api = await startTestApp();
  shop = await openShop(api);
  manager = await shop.staff('MANAGER');
  deps = { ...api, random: () => 0.5 };
});
afterEach(async () => {
  await expectStockToBalance(api);
  await shop.close();
  await api.stop();
});

const press = async (path = '', user = manager) => {
  const response = await shop.call('POST', `/api/manager/rush-hour${path}`, {
    cookie: user.cookie,
  });
  expect(response.status).toBe(200);
  return response.body as ManagerOverview;
};
/** Starts a smaller rush than the button does, which shows the same things sooner. */
const PLANNED = 12;
async function startSmall() {
  await press();
  await api.db.update(rushHours).set({ plannedOrders: PLANNED });
}
const theRush = async () => (await api.db.select().from(rushHours))[0]!;
/** Just before the end, when every order is due. */
const lastMoment = async () => (await theRush()).endsAt.getTime() - 1;
const tally = async () => {
  const rows = await api.db
    .select({ status: orders.status, total: count() })
    .from(orders)
    .where(eq(orders.isSimulated, true))
    .groupBy(orders.status);
  return Object.fromEntries(rows.map(({ status, total }) => [status, total]));
};
/** Far enough ahead for anybody to have walked anywhere. */
const LATER = Date.now() + 60 * 60 * 1000;
async function pickEverything(using = deps) {
  for (let round = 0; round < 500; round++) {
    if ((await movePickers(using, LATER)) === 0) return;
  }
  throw new Error('The pickers never finished');
}

describe('the plan', () => {
  const due = (elapsed: number) => ordersDue({ total: 40, elapsed, duration: 120 });

  it('starts slowly, peaks halfway and has everybody in before the end', () => {
    const everySecond = Array.from({ length: 121 }, (_, second) => due(second));
    expect(everySecond).toEqual(everySecond.toSorted((a, b) => a - b));
    expect([due(0), due(60), due(119), due(120), due(500)]).toEqual([0, 20, 40, 40, 40]);
    const [early, middle] = [due(20) - due(0), due(70) - due(50)];
    expect(middle).toBeGreaterThan(2 * early);
  });
});

describe('the button', () => {
  it('starts one rush hour, however many managers press it together', async () => {
    const colleague = await shop.staff('MANAGER');
    await Promise.all([press(), press(), press('', colleague), press('', colleague)]);
    const overview = await press();
    expect(overview.rushHour).toMatchObject({ sentOrders: 0, plannedOrders: RUSH_HOUR.orders });
    expect(await api.db.select().from(rushHours)).toHaveLength(1);

    const people = await api.db
      .select({ role: users.role, storeId: users.storeId, name: users.name })
      .from(users)
      .where(eq(users.isSimulated, true));
    expect(people.filter(({ role }) => role === 'PICKER')).toHaveLength(4);
    expect(people.filter(({ role }) => role === 'CUSTOMER')).toHaveLength(12);
    expect(people.every((person) => person.storeId === api.storeId)).toBe(true);
    expect(people.every((person) => person.name.endsWith('(simulated)'))).toBe(true);
  });

  it('stops it, and starts another one with the same people', async () => {
    await press();
    expect((await press('/stop')).rushHour).toBeNull();
    expect(await sendShoppers(deps, Date.now() + 1_000)).toBe(0);
    // Stopping when nothing runs is fine too.
    await press('/stop');

    expect((await press()).rushHour).toMatchObject({ sentOrders: 0 });
    expect(await api.db.select().from(rushHours)).toHaveLength(2);
    const [people] = await api.db
      .select({ total: count() })
      .from(users)
      .where(eq(users.isSimulated, true));
    expect(people!.total).toBe(16);
  });
});

describe('the simulated customers', () => {
  it('place and pay the orders as they become due, and no more than planned', async () => {
    await startSmall();
    const { startedAt, endsAt } = await theRush();
    const middle = (startedAt.getTime() + endsAt.getTime()) / 2;
    expect(await sendShoppers(deps, middle)).toBe(PLANNED / 2);
    expect(await sendShoppers(deps, middle)).toBe(0);
    expect((await theRush()).sentOrders).toBe(PLANNED / 2);
    expect(await sendShoppers(deps, await lastMoment())).toBe(PLANNED / 2);
    expect(await sendShoppers(deps, await lastMoment())).toBe(0);
    expect(await tally()).toEqual({ PAID: PLANNED });
    // They are gone once it is over, even if some orders never got in. The database
    // keeps the end in microseconds, so the first whole millisecond after it is the next one.
    await api.db.update(rushHours).set({ sentOrders: 0 });
    expect(await sendShoppers(deps, endsAt.getTime() + 1)).toBe(0);
    expect((await theRush()).sentOrders).toBe(0);
  });

  it('are not doubled when two workers send them in together', async () => {
    await startSmall();
    const now = await lastMoment();
    const sent = await Promise.all([1, 2, 3].map(() => sendShoppers(deps, now)));
    expect(sent.reduce((total, placed) => total + placed, 0)).toBe(PLANNED);
    expect(await tally()).toEqual({ PAID: PLANNED });
  });

  it('pay with the mock, even where real customers use Razorpay', async () => {
    const setup = setUpPayments(api.config);
    const razorpay = createRazorpayProvider({
      keyId: 'rzp_test_x',
      keySecret: 'x',
      webhookSecret: 'x',
    });
    razorpay.createOrder = () => Promise.reject(new Error('Razorpay was asked for money'));
    const using = {
      ...deps,
      payments: { ...setup, providers: paymentProviders(razorpay, [setup.mock]) },
    };
    await startSmall();
    expect(await sendShoppers(using, await lastMoment())).toBe(PLANNED);
    const used = await api.db.selectDistinct({ provider: payments.provider }).from(payments);
    expect(used).toEqual([{ provider: 'MOCK' }]);
  });

  it('leave without an order when everything is sold out', async () => {
    await api.db.execute(sql`
      WITH emptied AS (
        SELECT store_id, product_id, on_hand FROM inventory WHERE on_hand > 0
      ), booked AS (
        INSERT INTO stock_movements (store_id, product_id, delta_on_hand, delta_reserved, reason)
        SELECT store_id, product_id, -on_hand, 0, 'ADJUSTMENT' FROM emptied
      )
      UPDATE inventory SET on_hand = 0`);
    await startSmall();
    expect(await sendShoppers(deps, await lastMoment())).toBe(0);
    expect((await theRush()).sentOrders).toBe(PLANNED);
    expect(await tally()).toEqual({});
  });
});

describe('the simulated pickers', () => {
  it('pick and pack everything that was ordered, on trips with several orders', async () => {
    await startSmall();
    await sendShoppers(deps, await lastMoment());
    await pickEverything();
    expect(await tally()).toEqual({ PACKED: PLANNED });
    const trips = await api.db.select().from(pickBatches);
    expect(trips.length).toBeLessThan(PLANNED);
    expect(trips.every((trip) => trip.status === 'COMPLETED')).toBe(true);
    expect(new Set(trips.map((trip) => trip.pickerId)).size).toBe(4);
  });

  it('take as long as the walk does', async () => {
    const walk = { since: new Date(10_000).toISOString(), path: [], nextStop: 14, stops: [] };
    expect(readyAt(walk)).toBe(10_000 + 10_000 + 2_000);

    await startSmall();
    await sendShoppers(deps, await lastMoment());
    // Everybody sets off, but nobody is at a shelf yet.
    expect(await movePickers(deps, Date.now())).toBe(4);
    expect(await movePickers(deps, Date.now())).toBe(0);
    const checked = await api.db.select().from(orderItems).where(isNotNull(orderItems.resolvedAt));
    expect(checked).toEqual([]);
    expect(await movePickers(deps, LATER)).toBe(4);
  });

  it('leave the orders of real customers to real pickers', async () => {
    const real = await shop.paidOrder([1]);
    await startSmall();
    await sendShoppers(deps, await lastMoment());
    await pickEverything();
    const [order] = await api.db.select().from(orders).where(eq(orders.id, real.orderId));
    expect(order).toMatchObject({ status: 'PAID', batchId: null, isSimulated: false });

    const { body } = await shop.call('GET', '/api/manager/overview', { cookie: manager.cookie });
    const board = (body as ManagerOverview).orders;
    expect(board).toHaveLength(PLANNED + 1);
    expect(board.filter((entry) => !entry.isSimulated).map((entry) => entry.id)).toEqual([
      real.orderId,
    ]);
  });

  it('sometimes find a unit missing, which is refunded like any other', async () => {
    await startSmall();
    await sendShoppers({ ...deps, random: () => 0.5 }, await lastMoment());
    await pickEverything({ ...deps, random: () => 0 });
    const lines = await api.db.select().from(orderItems);
    expect(lines.length).toBeGreaterThan(0);
    expect(lines.every((line) => line.missingQty === 1)).toBe(true);
    const owed = await api.db.select().from(refunds);
    expect(owed).toHaveLength(PLANNED);
    while ((await sendDueRefunds({ db: api.db, logger: api.logger, ...api.payments })) > 0);
    const left = await api.db.select().from(refunds).where(eq(refunds.status, 'PENDING'));
    expect(left).toEqual([]);
  });

  it('put back what they had for an order that is cancelled', async () => {
    await startSmall();
    await sendShoppers(deps, await lastMoment());
    // Everybody sets off, and checks one item.
    await movePickers(deps, Date.now());
    await movePickers(deps, LATER);
    const [item] = await api.db.select().from(orderItems).where(gt(orderItems.pickedQty, 0));
    await shop.call('POST', `/api/orders/${item!.orderId}/cancel`, { cookie: manager.cookie });
    expect(await api.db.select().from(putBacks)).toMatchObject([
      { orderId: item!.orderId, doneAt: null },
    ]);
    await pickEverything();
    const [done] = await api.db.select().from(putBacks);
    expect(done!.doneAt).not.toBeNull();
    const [doneBy] = await api.db.select().from(users).where(eq(users.id, done!.doneBy!));
    expect(doneBy).toMatchObject({ role: 'PICKER', isSimulated: true });
  });

  it('do everything once when two workers move them together', async () => {
    await startSmall();
    const now = await lastMoment();
    for (let round = 0; round < 500; round++) {
      const steps = await Promise.all([1, 2].map(() => simulateRushHour(deps, now)));
      const later = await Promise.all([1, 2].map(() => movePickers(deps, LATER)));
      if ([...steps, ...later].every((handled) => handled === 0)) break;
    }
    expect(await tally()).toEqual({ PACKED: PLANNED });
  });
});

it('is left out of the demand that forecasts are made from', async () => {
  const real = await shop.paidOrder([3]);
  await startSmall();
  await sendShoppers(deps, await lastMoment());
  const paid = await api.db
    .select()
    .from(outbox)
    .where(sql`${outbox.payload}->>'status' = 'PAID'`);
  expect(paid).toHaveLength(PLANNED + 1);
  const consume = demandConsumer(api.db);
  for (const { eventId: id, type, payload } of paid) {
    await consume(storeEventSchema.parse({ id, type, payload }));
  }
  const demand = await api.db.select().from(hourlyDemand);
  expect(demand).toMatchObject([{ productId: real.productIds[0], units: 3 }]);
});

it('stays in the store it was started in, and marks everything it orders', async () => {
  await startSmall();
  await sendShoppers(deps, await lastMoment());
  const [store] = await api.db
    .insert(stores)
    .values({ name: 'Another store', layout: { rows: ['###', '#P#', '###'] } })
    .returning();
  const outsider = await shop.staff('MANAGER', store!.id);
  expect((await press('/stop', outsider)).rushHour).toBeNull();
  const { body } = await shop.call('GET', '/api/manager/overview', { cookie: manager.cookie });
  expect((body as ManagerOverview).rushHour).toMatchObject({ sentOrders: PLANNED });

  const bought = await api.db.select().from(orders);
  expect(bought).toHaveLength(PLANNED);
  expect(bought.every((order) => order.isSimulated)).toBe(true);
  expect(bought.every((order) => order.storeId === api.storeId)).toBe(true);
});
