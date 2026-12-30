import { spawn, type ChildProcess } from 'node:child_process';
import { once } from 'node:events';
import { fileURLToPath } from 'node:url';
import type { CheckoutResponse } from '@darkstore/contracts';
import { hourlyDemand, orderEvents, outbox, processedEvents } from '@darkstore/db';
import { count, inArray, isNotNull, isNull, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { startTestApp, type TestApp } from './helpers';
import { openShop, type Shop } from './shop-helpers';

let api: TestApp;
let shop: Shop;
const workers: ChildProcess[] = [];
beforeAll(async () => {
  api = await startTestApp();
  shop = await openShop(api);
});
afterAll(async () => {
  await Promise.all(workers.map(kill));
  await shop.close();
  await api.stop();
});

async function kill(worker: ChildProcess) {
  if (worker.exitCode !== null || worker.signalCode !== null) return;
  const exited = once(worker, 'exit');
  worker.kill('SIGKILL');
  await exited;
}

const waiting = async () => {
  const [row] = await api.db
    .select({ total: count() })
    .from(outbox)
    .where(isNull(outbox.publishedAt));
  return row!.total;
};

/*
 * Runs the real worker as its own process and kills it without warning, the way a
 * crash or a power cut would.
 */
describe('killing the worker', () => {
  function startWorker(): ChildProcess {
    const worker = spawn(process.execPath, ['--import', 'tsx', 'src/worker.ts'], {
      cwd: fileURLToPath(new URL('..', import.meta.url)),
      env: {
        ...process.env,
        NODE_ENV: 'test',
        LOG_LEVEL: 'error',
        WORKER_METRICS_PORT: '0',
        DATABASE_URL: api.databaseUrl,
        REDIS_PREFIX: api.config.REDIS_PREFIX,
        WEB_ORIGINS: api.config.WEB_ORIGINS.join(),
        JWT_SECRET: api.config.JWT_SECRET,
      },
      stdio: ['ignore', 'inherit', 'inherit'],
    });
    workers.push(worker);
    return worker;
  }

  it('loses no event and counts none twice', { timeout: 90_000 }, async () => {
    const [product] = await shop.productsWithStock([1_000]);
    const buyers = await shop.customers(80);
    await shop.fillCarts(buyers, [{ id: product!.id, qty: 2 }]);
    const placed = await Promise.all(
      buyers.map(async (buyer) => (await shop.checkout(buyer, 40_000)).body as CheckoutResponse),
    );

    const pay = (order: CheckoutResponse) =>
      shop.deliver(api.payments.mock.pay(order.payment.providerOrderId, 'success').webhook);
    const published = async () => {
      const [row] = await api.db
        .select({ total: count() })
        .from(outbox)
        .where(isNotNull(outbox.publishedAt));
      return row!.total;
    };

    // Paid with no worker running at all, as after a crash right behind the commit.
    for (const order of placed.slice(0, 20)) await pay(order);
    expect(await waiting()).toBeGreaterThanOrEqual(100);

    // Killed three times, each time as soon as it has started working through events.
    for (let round = 1; round <= 3; round++) {
      const before = await published();
      const worker = startWorker();
      const paying = Promise.all(placed.slice(round * 20, (round + 1) * 20).map(pay));
      await vi.waitFor(async () => expect(await published()).toBeGreaterThan(before), {
        timeout: 15_000,
        interval: 5,
      });
      await kill(worker);
      await paying;
    }

    // One more, left alone, has to pick up every loose end.
    startWorker();
    const paidIds = placed.map((order) => order.orderId);
    await vi.waitFor(
      async () => {
        expect(await waiting()).toBe(0);
        const [handled] = await api.db.select({ total: count() }).from(processedEvents);
        expect(handled!.total).toBe(80);
      },
      { timeout: 40_000, interval: 200 },
    );
    const demand = await api.db.select().from(hourlyDemand);
    expect(demand.reduce((total, row) => total + row.units, 0)).toBe(160);
    expect(new Set(demand.map((row) => row.productId))).toEqual(new Set([product!.id]));

    // Every change of every order has its event.
    const changes = await api.db
      .select({ orderId: orderEvents.orderId, version: orderEvents.version })
      .from(orderEvents)
      .where(inArray(orderEvents.orderId, paidIds));
    const events = await api.db
      .select({
        orderId: outbox.aggregateId,
        version: sql<number>`(${outbox.payload}->>'version')::int`,
      })
      .from(outbox)
      .where(inArray(outbox.aggregateId, paidIds));
    const key = (row: { orderId: string; version: number }) => `${row.orderId} ${row.version}`;
    expect(changes).toHaveLength(160);
    expect(events.map(key).sort()).toEqual(changes.map(key).sort());
  });
});
