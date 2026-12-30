import type { PickerWork } from '@darkstore/contracts';
import { hourlyDemand, orderEvents, orders, outbox, pickBatches } from '@darkstore/db';
import { and, asc, eq, inArray } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { demandConsumer } from '../src/modules/events/demand';
import { storeEventSchema } from '../src/modules/events/outbox';
import { startTestApp, type TestApp } from './helpers';
import { errorCode, pickerActions, type Staff } from './picker-helpers';
import { expectStockToBalance, openShop, type Shop } from './shop-helpers';

let api: TestApp;
let shop: Shop;
let app: ReturnType<typeof pickerActions>;
let manager: Staff;
beforeAll(async () => {
  api = await startTestApp();
  shop = await openShop(api);
  app = pickerActions(shop);
  manager = await shop.staff('MANAGER');
});
afterEach(() => expectStockToBalance(api));
afterAll(async () => {
  await shop.close();
  await api.stop();
});

const cancel = (user: Staff, orderId: string) =>
  shop.call('POST', `/api/orders/${orderId}/cancel`, { cookie: user.cookie });
const orderRow = async (orderId: string) =>
  (await api.db.select().from(orders).where(eq(orders.id, orderId)))[0]!;
const batchesOf = (picker: Staff) =>
  api.db
    .select()
    .from(pickBatches)
    .where(eq(pickBatches.pickerId, picker.id))
    .orderBy(asc(pickBatches.createdAt));

async function startTrip(...orderIds: string[]) {
  const picker = await shop.staff('PICKER');
  const response = await app.start(picker, ...orderIds);
  expect(response.status).toBe(200);
  return { picker, trip: (response.body as PickerWork).pick! };
}

describe('handing an order back', () => {
  it('puts it in the queue where it was, and the next picker goes on from there', async () => {
    const { orderId, productIds, buyer } = await shop.paidOrder([3, 2, 1]);
    const later = await shop.paidOrder([1]);
    const before = await orderRow(orderId);
    const { picker, trip } = await startTrip(orderId);
    const [found, partly, open] = trip.items as [
      (typeof trip.items)[0],
      (typeof trip.items)[0],
      (typeof trip.items)[0],
    ];
    await app.resolve(picker, found.id, found.qty, 0);
    await app.resolve(picker, partly.id, 0, partly.qty);

    const response = await app.handBack(picker, orderId);
    expect(response.status).toBe(200);
    const work = response.body as PickerWork;
    expect(work).toMatchObject({ pick: null, calledOff: [], putBacks: [] });
    const ids = work.waiting.map((order) => order.id);
    expect(ids.indexOf(orderId)).toBeLessThan(ids.indexOf(later.orderId));
    expect(work.waiting[ids.indexOf(orderId)]).toMatchObject({
      unitCount: 6,
      baggedCount: found.qty,
      promisedAt: before.promisedAt!.toISOString(),
    });
    expect(await orderRow(orderId)).toMatchObject({
      status: 'PAID',
      batchId: null,
      paidAt: before.paidAt,
      promisedAt: before.promisedAt,
    });
    expect((await batchesOf(picker))[0]).toMatchObject({ status: 'CANCELLED' });
    // Nothing is certain for the customer until the order is packed.
    const seen = await shop.getOrder(buyer, orderId);
    expect(seen.items.every((item) => item.missingQty === 0)).toBe(true);

    const next = await startTrip(orderId);
    expect(next.trip.orders).toMatchObject([{ id: orderId, bag: 1, baggedCount: found.qty }]);
    const answers = next.trip.items.map(({ id, isResolved, pickedQty, missingQty }) => ({
      id,
      isResolved,
      pickedQty,
      missingQty,
    }));
    expect(answers).toHaveLength(3);
    // The one that is left comes last, and is the only stop on the way.
    expect(answers[2]).toEqual({ id: open.id, isResolved: false, pickedQty: 0, missingQty: 0 });
    expect(answers).toContainEqual({
      id: partly.id,
      isResolved: true,
      pickedQty: 0,
      missingQty: partly.qty,
    });
    expect(next.trip.walk.path[0]).toEqual({ x: 3, y: 14 });
    expect(next.trip.distance).toBe(2 * next.trip.walk.nextStop);

    await app.findAll(next.picker);
    expect((await app.pack(next.picker, orderId)).status).toBe(200);
    for (const [index, productId] of productIds.entries()) {
      expect(await shop.stockOf(productId)).toEqual({
        onHand: 10 - [3, 2, 1][index]!,
        reserved: 0,
      });
    }
  });

  it('leaves only the packing when everything was found already', async () => {
    const { orderId } = await shop.paidOrder([2, 1]);
    const { picker } = await startTrip(orderId);
    await app.findAll(picker);
    await app.handBack(picker, orderId);
    const next = await startTrip(orderId);
    expect(next.trip).toMatchObject({ distance: 0, orders: [{ baggedCount: 3 }] });
    expect(next.trip.walk.path).toEqual([{ x: 3, y: 14 }]);
    expect((await app.pack(next.picker, orderId)).status).toBe(200);
    expect((await orderRow(orderId)).status).toBe('PACKED');
  });

  it('lets the picker go on with the other bags, which keep their numbers', async () => {
    const orderIds = [];
    for (let i = 0; i < 3; i++) orderIds.push((await shop.paidOrder([1])).orderId);
    const [first, second, third] = orderIds as [string, string, string];
    const { picker } = await startTrip(...orderIds);
    const work = (await app.handBack(picker, first)).body as PickerWork;
    expect(work.pick).toMatchObject({
      bagCount: 3,
      orders: [
        { id: second, bag: 2 },
        { id: third, bag: 3 },
      ],
    });
    // Also once somebody else has it, for whom it is the only one.
    const { trip } = await startTrip(first);
    expect(trip).toMatchObject({ bagCount: 1, orders: [{ id: first, bag: 1 }] });
    expect((await app.workOf(picker)).pick!.orders.map(({ bag }) => bag)).toEqual([2, 3]);

    await app.findAll(picker);
    await app.pack(picker, second);
    await app.handBack(picker, third);
    // One bag was packed, so the trip was not for nothing.
    expect((await batchesOf(picker))[0]).toMatchObject({ status: 'COMPLETED' });
  });

  it('can be repeated when the answer was lost, whoever has the order by then', async () => {
    const { orderId } = await shop.paidOrder([1]);
    const { picker } = await startTrip(orderId);
    const answers = await Promise.all([1, 2, 3, 4].map(() => app.handBack(picker, orderId)));
    expect(answers.map((answer) => answer.status)).toEqual([200, 200, 200, 200]);
    const next = await startTrip(orderId);
    expect((await app.handBack(picker, orderId)).status).toBe(200);
    expect(await orderRow(orderId)).toMatchObject({ status: 'PICKING', batchId: next.trip.id });

    const history = await api.db
      .select({ to: orderEvents.toStatus, by: orderEvents.actorId, reason: orderEvents.reason })
      .from(orderEvents)
      .where(and(eq(orderEvents.orderId, orderId), eq(orderEvents.fromStatus, 'PICKING')));
    expect(history).toEqual([{ to: 'PAID', by: picker.id, reason: 'Handed back by the picker' }]);
  });

  it('is up to the picker who has it, and only until it is packed', async () => {
    const { orderId } = await shop.paidOrder([1]);
    const stranger = await shop.staff('PICKER');
    expect((await app.handBack(stranger, orderId)).status).toBe(404);
    const { picker } = await startTrip(orderId);
    expect((await app.handBack(stranger, orderId)).status).toBe(404);
    expect((await orderRow(orderId)).status).toBe('PICKING');
    await app.findAll(picker);
    await app.pack(picker, orderId);
    expect(errorCode(await app.handBack(picker, orderId))).toBe('PICK_CLOSED');
    expect((await orderRow(orderId)).status).toBe('PACKED');
  });

  it('lets the customer cancel again, and somebody empties the bag', async () => {
    const { orderId, buyer } = await shop.paidOrder([2]);
    const { picker } = await startTrip(orderId);
    await app.findAll(picker);
    expect((await cancel(buyer, orderId)).status).toBe(409);
    await app.handBack(picker, orderId);
    expect((await cancel(buyer, orderId)).status).toBe(200);
    const { putBacks } = await app.workOf(picker);
    expect(putBacks.find((entry) => entry.orderId === orderId)).toMatchObject({
      bag: null,
      items: [{ qty: 2 }],
    });
  });

  it('and cancelling at the same moment leave one consistent result', async () => {
    for (let round = 0; round < 6; round++) {
      const [first, second] = [await shop.paidOrder([1]), await shop.paidOrder([1])];
      const { picker } = await startTrip(first.orderId, second.orderId);
      const [handedBack, cancelled] = await Promise.all([
        app.handBack(picker, first.orderId),
        cancel(manager, first.orderId),
        app.handBack(picker, second.orderId),
      ]);
      expect(cancelled.status).toBe(200);
      // Either it was handed back and then cancelled, or it was too late for that.
      expect([200, 409]).toContain(handedBack.status);
      expect((await orderRow(first.orderId)).status).toBe('CANCELLED');
      expect((await orderRow(second.orderId)).status).toBe('PAID');
      expect((await batchesOf(picker))[0]).toMatchObject({ status: 'CANCELLED' });
    }
  });

  it('does not count its units as demand a second time', async () => {
    const { orderId, productIds } = await shop.paidOrder([4]);
    const { picker } = await startTrip(orderId);
    await app.handBack(picker, orderId);
    const events = await api.db
      .select({ id: outbox.eventId, type: outbox.type, payload: outbox.payload })
      .from(outbox)
      .where(eq(outbox.aggregateId, orderId));
    const paid = events.filter(({ payload }) => payload.status === 'PAID');
    expect(paid).toHaveLength(2);
    for (const event of events) await demandConsumer(api.db)(storeEventSchema.parse(event));
    const demand = await api.db
      .select({ units: hourlyDemand.units })
      .from(hourlyDemand)
      .where(inArray(hourlyDemand.productId, productIds));
    expect(demand).toEqual([{ units: 4 }]);
  });
});
