import { once } from 'node:events';
import type { AddressInfo } from 'node:net';
import {
  idempotencyKeys,
  outbox,
  processedEvents,
  refreshTokens,
  stockMovements,
  users,
} from '@darkstore/db';
import { count, eq, isNull, sql } from 'drizzle-orm';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { watchBacklog } from '../src/modules/events/backlog';
import { startInternalServer } from '../src/platform/internal-server';
import { createMetrics } from '../src/platform/metrics';
import { startSweep } from '../src/platform/sweeps';
import { tidyUp } from '../src/platform/tidy-up';
import { startTestApp, type TestApp } from './helpers';
import { openShop, type Shop } from './shop-helpers';

let api: TestApp;
let shop: Shop;
beforeAll(async () => {
  api = await startTestApp();
  shop = await openShop(api);
});
afterAll(async () => {
  await shop.close();
  await api.stop();
});

/** The value of one line, found by its name and all of the given labels. */
async function read(name: string, labels: Record<string, string> = {}, metrics = api.metrics) {
  const line = (await metrics.registry.metrics())
    .split('\n')
    .find(
      (candidate) =>
        new RegExp(`^${name}[{ ]`).test(candidate) &&
        Object.entries(labels).every(([key, value]) => candidate.includes(`${key}="${value}"`)),
    );
  return line === undefined ? undefined : Number(line.split(' ').at(-1));
}

describe('requests', () => {
  const requests = (labels: Record<string, string>) =>
    read('http_request_duration_seconds_count', labels);

  it('are timed under the pattern of their route, not under every address', async () => {
    const { buyer, orderId } = await shop.paidOrder([1]);
    const other = await shop.paidOrder([1]);
    await shop.call('GET', `/api/orders/${orderId}`, { cookie: buyer.cookie });
    await shop.call('GET', `/api/orders/${other.orderId}`, { cookie: buyer.cookie });
    const route = '/api/orders/:orderId';
    expect(await requests({ method: 'GET', route, status: '200' })).toBe(1);
    expect(await requests({ method: 'GET', route, status: '404' })).toBe(1);
    expect(await api.metrics.registry.metrics()).not.toContain(orderId);
  });

  it('that match nothing share one name, so nobody can fill the memory with new ones', async () => {
    await request(api.app).get('/api/made-up-1');
    await request(api.app).get('/api/made-up-2');
    expect(await requests({ route: 'unmatched', status: '404' })).toBe(2);
    expect(await api.metrics.registry.metrics()).not.toContain('made-up');
  });

  it('that are refused are counted by reason', async () => {
    const [buyer] = await shop.customers(1);
    const before = (await read('http_errors_total', { code: 'CART_EMPTY' })) ?? 0;
    await shop.checkout(buyer!, 100);
    expect(await read('http_errors_total', { code: 'CART_EMPTY' })).toBe(before + 1);
  });

  it('cannot reach the metrics on the public port', async () => {
    await request(api.app).get('/metrics').expect(404);
  });
});

describe('the internal server', () => {
  it('serves metrics and says whether the process is ready', async () => {
    let isReady: () => Promise<boolean> = () => Promise.resolve(true);
    const metrics = createMetrics('worker');
    const server = startInternalServer({
      port: 0,
      logger: api.logger,
      metrics,
      isReady: () => isReady(),
    });
    await once(server, 'listening');
    const at = request(`http://127.0.0.1:${(server.address() as AddressInfo).port}`);
    try {
      const answer = await at.get('/metrics').expect(200);
      expect(answer.headers['content-type']).toMatch(/^text\/plain/);
      expect(answer.text).toMatch(/process_cpu_seconds_total\{process="worker"\} /);
      await at.get('/ready').expect(200);
      isReady = () => Promise.resolve(false);
      await at.get('/ready').expect(503);
      isReady = () => Promise.reject(new Error('unknown'));
      await at.get('/ready').expect(503);
      await at.get('/').expect(404);

      metrics.watch('broken', 'Cannot be read', () => Promise.reject(new Error('away')));
      await at.get('/metrics').expect(500);
    } finally {
      server.close();
    }
  });
});

describe('background work', () => {
  it('is timed, and failures are counted apart', async () => {
    const metrics = createMetrics('worker');
    const run = vi
      .fn<() => Promise<number>>()
      .mockRejectedValueOnce(new Error('once'))
      .mockResolvedValue(1);
    const sweep = startSweep({ logger: api.logger, metrics }, { name: 'try', everyMs: 1, run });
    await vi.waitFor(() => expect(run.mock.calls.length).toBeGreaterThan(2));
    await sweep.stop();
    const runs = (result: string) =>
      read('sweep_duration_seconds_count', { sweep: 'try', result }, metrics);
    expect(await runs('failed')).toBe(1);
    expect(await runs('done')).toBe(run.mock.calls.length - 1);
  });

  it('shows how many events wait, and for how long', async () => {
    const metrics = createMetrics('worker');
    watchBacklog(api.db, metrics);
    await shop.paidOrder([1]);
    const [row] = await api.db
      .select({ total: count() })
      .from(outbox)
      .where(isNull(outbox.publishedAt));
    expect(row!.total).toBeGreaterThan(0);
    expect(await read('outbox_waiting_events', {}, metrics)).toBe(row!.total);

    await api.db.update(outbox).set({ createdAt: sql`now() - interval '90 seconds'` });
    const age = await read('outbox_oldest_event_seconds', {}, metrics);
    expect(age).toBeGreaterThanOrEqual(90);
    expect(age).toBeLessThan(100);

    await api.db.update(outbox).set({ publishedAt: sql`now()` });
    expect(await read('outbox_waiting_events', {}, metrics)).toBe(0);
    expect(await read('outbox_oldest_event_seconds', {}, metrics)).toBe(0);
  });
});

describe('tidying up', () => {
  const daysAgo = (days: number) => new Date(Date.now() - days * 24 * 60 * 60 * 1000);

  it('deletes what no repeat can need any more, and nothing else', async () => {
    const { orderId, buyer } = await shop.paidOrder([1]);
    await tidyUp(api.db);
    const booked = await api.db.select().from(stockMovements);
    const [user] = await api.db.select().from(users);

    const event = (type: string, publishedAt: Date | null) => ({
      type,
      aggregateId: orderId,
      payload: {},
      createdAt: daysAgo(60),
      publishedAt,
    });
    await api.db.delete(outbox);
    await api.db
      .insert(outbox)
      .values([
        event('sent long ago', daysAgo(8)),
        event('sent', daysAgo(6)),
        event('unsent', null),
      ]);
    await api.db.insert(processedEvents).values(
      [31, 29].map((days) => ({
        consumer: `${days} days`,
        eventId: crypto.randomUUID(),
        processedAt: daysAgo(days),
      })),
    );
    await api.db.delete(idempotencyKeys);
    await api.db.insert(idempotencyKeys).values(
      [8, 6].map((days) => ({
        userId: buyer.id,
        key: `${days} days`,
        requestHash: 'x',
        orderId,
        createdAt: daysAgo(days),
      })),
    );
    await api.db.insert(refreshTokens).values(
      [2, -2].map((days) => ({
        userId: user!.id,
        familyId: crypto.randomUUID(),
        tokenHash: `${days} days`,
        expiresAt: daysAgo(days),
      })),
    );

    expect(await tidyUp(api.db)).toBe(4);
    const events = await api.db.select().from(outbox).orderBy(outbox.id);
    expect(events.map(({ type }) => type)).toEqual(['sent', 'unsent']);
    expect(await api.db.select().from(processedEvents)).toMatchObject([{ consumer: '29 days' }]);
    expect(await api.db.select().from(idempotencyKeys)).toMatchObject([{ key: '6 days' }]);
    expect(
      await api.db.select().from(refreshTokens).where(eq(refreshTokens.userId, user!.id)),
    ).toMatchObject([{ tokenHash: '-2 days' }]);
    expect(await api.db.select().from(stockMovements)).toHaveLength(booked.length);
  });
});
