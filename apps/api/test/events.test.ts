import { once } from 'node:events';
import { connect, createServer, type AddressInfo, type Socket } from 'node:net';
import { hourlyDemand, orders, outbox } from '@darkstore/db';
import { and, count, eq, isNull, sql } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { demandConsumer } from '../src/modules/events/demand';
import {
  relayOutbox,
  storeEventSchema,
  type EventQueue,
  type StoreEvent,
} from '../src/modules/events/outbox';
import { openEventQueue, startEventWorker } from '../src/modules/events/queue';
import { startTestApp, type TestApp } from './helpers';
import { openShop, type Shop } from './shop-helpers';

let api: TestApp;
let shop: Shop;
const cleanUps: (() => Promise<void>)[] = [];
beforeAll(async () => {
  api = await startTestApp();
  shop = await openShop(api);
});
afterEach(async () => {
  for (const cleanUp of cleanUps.splice(0)) await cleanUp();
});
afterAll(async () => {
  await shop.close();
  await api.stop();
});

/** Every test gets a queue of its own. */
function queueOptions() {
  const prefix = `${api.config.REDIS_PREFIX}:${crypto.randomUUID()}`;
  return { redisUrl: api.config.REDIS_URL, prefix, logger: api.logger, metrics: api.metrics };
}
async function openQueue(options = queueOptions()) {
  const queue = openEventQueue(options);
  cleanUps.push(() => queue.close());
  await vi.waitFor(() => expect(queue.isReady()).toBe(true));
  return queue;
}

const waiting = async () => {
  const [row] = await api.db
    .select({ total: count() })
    .from(outbox)
    .where(isNull(outbox.publishedAt));
  return row!.total;
};
/** Units of a product counted as demand. */
const demandFor = async (productId: string) => {
  const rows = await api.db
    .select()
    .from(hourlyDemand)
    .where(eq(hourlyDemand.productId, productId));
  return rows.reduce((total, row) => total + row.units, 0);
};
const paidEvent = async (orderId: string): Promise<StoreEvent> => {
  const [row] = await api.db
    .select()
    .from(outbox)
    .where(and(eq(outbox.aggregateId, orderId), sql`${outbox.payload}->>'status' = 'PAID'`));
  return storeEventSchema.parse({ id: row!.eventId, type: row!.type, payload: row!.payload });
};

describe('the relay', () => {
  it('leaves events in Postgres while Redis is away', async () => {
    await shop.paidOrder([1]);
    const before = await waiting();
    expect(before).toBeGreaterThan(0);
    const publish = vi.fn<EventQueue['publish']>();
    expect(await relayOutbox(api.db, { isReady: () => false, publish })).toBe(0);
    expect(publish).not.toHaveBeenCalled();
    expect(await waiting()).toBe(before);
  });

  it('keeps an event that reached the queue when it died before marking it', async () => {
    const { orderId, productIds } = await shop.paidOrder([3]);
    const options = queueOptions();
    const queue = await openQueue(options);
    const before = await waiting();

    const dying: EventQueue = {
      isReady: () => true,
      publish: async (events) => {
        await queue.publish(events);
        throw new Error('The process died here');
      },
    };
    await expect(relayOutbox(api.db, dying)).rejects.toThrow('died');
    expect(await waiting()).toBe(before);

    // Consumed once from the first try, then sent again by the next relay.
    const worker = startEventWorker({ ...options, consumers: [demandConsumer(api.db)] });
    cleanUps.unshift(() => worker.close());
    await vi.waitFor(async () => expect(await demandFor(productIds[0]!)).toBe(3), 5_000);
    expect(await relayOutbox(api.db, queue)).toBe(before);
    expect(await waiting()).toBe(0);
    await demandConsumer(api.db)(await paidEvent(orderId));
    expect(await demandFor(productIds[0]!)).toBe(3);
  });

  it('shares a backlog between relays without sending anything twice', async () => {
    const { orderId } = await shop.paidOrder([1]);
    const { payload } = await paidEvent(orderId);
    await api.db.insert(outbox).values(
      Array.from({ length: 450 }, () => ({
        type: 'order.refund_changed',
        aggregateId: orderId,
        payload,
      })),
    );
    const total = await waiting();
    const sent: string[] = [];
    const queue: EventQueue = {
      isReady: () => true,
      publish: async (events) => {
        await new Promise((done) => setTimeout(done, 20));
        sent.push(...events.map((event) => event.id));
      },
    };
    const counts = await Promise.all([1, 2, 3].map(() => relayOutbox(api.db, queue)));
    expect(counts.reduce((sum, handled) => sum + handled, 0)).toBe(total);
    expect(sent).toHaveLength(total);
    expect(new Set(sent).size).toBe(total);
    expect(await waiting()).toBe(0);
  });
});

describe('consumers', () => {
  it('count demand once, even when an event arrives many times at once', async () => {
    const { orderId, productIds } = await shop.paidOrder([2, 5]);
    const event = await paidEvent(orderId);
    await Promise.all(Array.from({ length: 10 }, () => demandConsumer(api.db)(event)));
    expect(await demandFor(productIds[0]!)).toBe(2);
    expect(await demandFor(productIds[1]!)).toBe(5);
  });

  it('leave simulated orders out of demand', async () => {
    const { orderId, productIds } = await shop.paidOrder([2]);
    await api.db.update(orders).set({ isSimulated: true }).where(eq(orders.id, orderId));
    await demandConsumer(api.db)(await paidEvent(orderId));
    expect(await demandFor(productIds[0]!)).toBe(0);
  });

  it('retry after a failure without holding up the others', async () => {
    const event = await paidEvent((await shop.paidOrder([1])).orderId);
    const options = queueOptions();
    const queue = await openQueue(options);
    const flaky = vi.fn(() => Promise.resolve()).mockRejectedValueOnce(new Error('Not now'));
    const healthy = vi.fn(() => Promise.resolve());
    const worker = startEventWorker({ ...options, consumers: [flaky, healthy] });
    cleanUps.unshift(() => worker.close());

    await queue.publish([event]);
    await vi.waitFor(() => expect(healthy).toHaveBeenCalledWith(event), 5_000);
    await vi.waitFor(() => expect(flaky).toHaveBeenCalledTimes(2), 5_000);
  });
});

describe('the queue', () => {
  /** Stands between the queue and Redis, so that Redis can seem to start late or go away. */
  function redisProxy() {
    const target = new URL(api.config.REDIS_URL);
    const open = new Set<Socket>();
    const server = createServer((socket) => {
      const redis = connect(Number(target.port), target.hostname);
      for (const [from, to] of [
        [socket, redis],
        [redis, socket],
      ] as const) {
        open.add(from);
        from.pipe(to);
        from.on('error', () => to.destroy());
        from.on('close', () => to.destroy());
      }
    });
    let port = 0;
    const start = async () => {
      server.listen(port, '127.0.0.1');
      await once(server, 'listening');
      port = (server.address() as AddressInfo).port;
      return `redis://127.0.0.1:${port}`;
    };
    const stop = async () => {
      const closed = once(server, 'close');
      server.close();
      for (const socket of open) socket.destroy();
      open.clear();
      await closed;
    };
    return { start, stop };
  }

  it('starts without Redis and recovers whenever it comes back', async () => {
    const event = await paidEvent((await shop.paidOrder([1])).orderId);
    const proxy = redisProxy();
    const redisUrl = await proxy.start();
    await proxy.stop();

    const queue = openEventQueue({ ...queueOptions(), redisUrl });
    cleanUps.push(() => queue.close());
    for (let round = 0; round < 2; round++) {
      await vi.waitFor(() => expect(queue.isReady()).toBe(false));
      await expect(queue.publish([event])).rejects.toThrow('not reachable');
      await proxy.start();
      await vi.waitFor(() => expect(queue.isReady()).toBe(true), 5_000);
      await queue.publish([event]);
      await proxy.stop();
    }
  });
});
