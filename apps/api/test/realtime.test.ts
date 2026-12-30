import { randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import {
  SOCKET_PATH,
  type ClientToServerEvents,
  type PickerWork,
  type ServerToClientEvents,
} from '@darkstore/contracts';
import { outbox, stores } from '@darkstore/db';
import { isNull } from 'drizzle-orm';
import { io as connect, type Socket } from 'socket.io-client';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { createAccessTokens } from '../src/modules/auth/access-tokens';
import { ACCESS_COOKIE } from '../src/modules/auth/cookies';
import { relayOutbox } from '../src/modules/events/outbox';
import { openEventQueue, startEventWorker } from '../src/modules/events/queue';
import { createAnnouncer, realtimeConsumer } from '../src/modules/realtime/announce';
import { SOCKETS_PER_USER, startSocketServer } from '../src/modules/realtime/socket-server';
import { connectRedis } from '../src/platform/redis';
import { startSweep } from '../src/platform/sweeps';
import { startTestApp, WEB_ORIGIN, type TestApp } from './helpers';
import { pickerActions } from './picker-helpers';
import { openShop, type Shop } from './shop-helpers';

type Client = Socket<ServerToClientEvents, ClientToServerEvents>;
type Announce = ReturnType<typeof createAnnouncer>;

let api: TestApp;
let shop: Shop;
let announce: Announce;
/** Two API servers, as in a deployment with more than one. */
let servers: { url: string; sockets: ReturnType<typeof startSocketServer> }[];
const clients: Client[] = [];
const closers: (() => unknown)[] = [];

beforeAll(async () => {
  api = await startTestApp();
  shop = await openShop(api);
  servers = await Promise.all(
    [1, 2].map(async () => {
      const server = createServer(api.app);
      const sockets = startSocketServer(server, api);
      await new Promise<void>((done) => server.listen(0, done));
      closers.push(() => sockets.close());
      return { url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, sockets };
    }),
  );

  // The same pieces the worker process runs.
  const { REDIS_URL: redisUrl, REDIS_PREFIX: prefix } = api.config;
  const publisher = connectRedis(redisUrl, api.logger);
  announce = createAnnouncer(publisher, prefix);
  const options = { redisUrl, prefix, logger: api.logger, metrics: api.metrics };
  const queue = openEventQueue(options);
  const worker = startEventWorker({ ...options, consumers: [realtimeConsumer(announce)] });
  const relay = startSweep(api, {
    name: 'relay',
    everyMs: 25,
    run: () => relayOutbox(api.db, queue),
  });
  closers.push(
    () => relay.stop(),
    () => worker.close(),
    () => queue.close(),
    () => publisher.disconnect(),
  );
});
afterEach(() => {
  for (const client of clients.splice(0)) client.disconnect();
});
afterAll(async () => {
  for (const close of closers) await close();
  await shop.close();
  await api.stop();
});

function open(cookie: string | undefined, options: { origin?: string; server?: number } = {}) {
  const client: Client = connect(servers[options.server ?? 0]!.url, {
    path: SOCKET_PATH,
    addTrailingSlash: false,
    transports: ['websocket'],
    reconnection: false,
    forceNew: true,
    extraHeaders: { origin: options.origin ?? WEB_ORIGIN, ...(cookie ? { cookie } : {}) },
  });
  clients.push(client);
  return client;
}

/** A connected client and everything it has been sent. */
async function listen(user: { cookie: string }, server = 0) {
  const client = open(user.cookie, { server });
  const heard: unknown[][] = [];
  client.onAny((...message: unknown[]) => heard.push(message));
  await new Promise<void>((resolve, reject) => {
    client.once('connect', resolve);
    client.once('connect_error', reject);
  });
  return { client, heard };
}

const refusal = (client: Client) =>
  new Promise<string>((resolve, reject) => {
    client.once('connect', () => reject(new Error('It was let in')));
    client.once('connect_error', (error) => resolve(error.message));
  });

const ID = '00000000-0000-4000-8000-000000000000';
const change = (orderId: string) => ({ orderId, version: 9, status: 'DELIVERED' as const });

describe('who hears about an order', () => {
  it('is its customer and its managers, on any server, and nobody else', async () => {
    const [stranger] = await shop.customers(1);
    const [store] = await api.db
      .insert(stores)
      .values({ name: 'Another store', layout: { rows: ['###', '#P#', '###'] } })
      .returning();
    const { buyer, orderId, providerOrderId } = await shop.unpaidOrder();

    const customer = await listen(buyer);
    const otherTab = await listen(buyer, 1);
    const manager = await listen(await shop.staff('MANAGER'), 1);
    const picker = await listen(await shop.staff('PICKER'));
    const outsiders = await Promise.all([
      listen(stranger!),
      listen(await shop.staff('MANAGER', store!.id)),
      listen(await shop.staff('PICKER', store!.id), 1),
    ]);
    // Asking for a room, in every way someone might try, does nothing.
    for (const { client } of outsiders) {
      const ask = client.emit.bind(client) as unknown as (...message: unknown[]) => void;
      for (const name of ['join', 'subscribe', 'room', 'order.changed', 'watch']) {
        ask(name, `customer:${buyer.id}`);
        ask(name, { room: `managers:${api.storeId}`, orderId });
      }
    }

    await shop.deliver(api.payments.mock.pay(providerOrderId, 'success').webhook);
    const paid = ['order.changed', { orderId, version: 2, status: 'PAID' }];
    for (const { heard } of [customer, otherTab, manager]) {
      await vi.waitFor(() => expect(heard).toContainEqual(paid), 5_000);
    }
    await vi.waitFor(() => expect(picker.heard).toContainEqual(['queue.changed']), 5_000);

    // A later message on the same connection proves that nothing else is still on its way.
    await announce([`customer:${stranger!.id}`, `managers:${store!.id}`], 'resync');
    await announce([`pickers:${store!.id}`, `pickers:${api.storeId}`], 'resync');
    for (const { heard } of [...outsiders, picker]) {
      await vi.waitFor(() => expect(heard.at(-1)).toEqual(['resync']));
    }
    for (const { heard } of outsiders) expect(heard).toEqual([['resync']]);
    // Pickers learn that the queue moved, never which order or whose.
    expect(JSON.stringify(picker.heard)).not.toContain(orderId);
  });

  it('is only the managers while items are being checked', async () => {
    const { buyer, orderId } = await shop.paidOrder([2]);
    const picker = await shop.staff('PICKER');
    const app = pickerActions(shop);
    const { body } = await app.start(picker, orderId);
    const [item] = (body as PickerWork).pick!.items;

    const customer = await listen(buyer);
    const colleague = await listen(await shop.staff('PICKER'));
    const manager = await listen(await shop.staff('MANAGER'), 1);
    await app.resolve(picker, item!.id, 1, 1);
    await vi.waitFor(() => expect(manager.heard).toContainEqual(['floor.changed']), 5_000);
    await announce([`customer:${buyer.id}`, `pickers:${api.storeId}`], 'resync');
    for (const { heard } of [customer, colleague]) {
      await vi.waitFor(() => expect(heard.at(-1)).toEqual(['resync']));
      // The start of the trip may still arrive, but nothing about its items.
      expect(heard.map(([name]) => name)).not.toContain('floor.changed');
    }
    const changes = customer.heard.filter(([name]) => name === 'order.changed');
    expect(changes.every(([, change]) => (change as { version: number }).version <= 3)).toBe(true);
  });

  it('is asked to look again when stock or put-backs change, only in that store', async () => {
    const [product] = await shop.productsWithStock([5]);
    const { orderId } = await shop.paidOrder([1]);
    const [managerUser, pickerUser] = [await shop.staff('MANAGER'), await shop.staff('PICKER')];
    const app = pickerActions(shop);
    await app.start(pickerUser, orderId);
    await app.findAll(pickerUser);
    await shop.call('POST', `/api/orders/${orderId}/cancel`, { cookie: managerUser.cookie });
    // Everything up to here has been announced once the queue is empty.
    await vi.waitFor(async () => {
      const left = await api.db.select().from(outbox).where(isNull(outbox.publishedAt));
      expect(left).toEqual([]);
    }, 5_000);

    const manager = await listen(await shop.staff('MANAGER'), 1);
    const picker = await listen(await shop.staff('PICKER'), 1);
    await shop.call('PUT', `/api/manager/counts/${randomUUID()}`, {
      cookie: managerUser.cookie,
      body: { productId: product!.id, counted: 4 },
    });
    await vi.waitFor(() => expect(manager.heard).toContainEqual(['floor.changed']), 5_000);
    manager.heard.length = 0;
    await shop.call('PUT', `/api/manager/deliveries/${randomUUID()}`, {
      cookie: managerUser.cookie,
      body: { items: [{ productId: product!.id, qty: 4 }] },
    });
    await vi.waitFor(() => expect(manager.heard).toContainEqual(['floor.changed']), 5_000);
    picker.heard.length = 0;
    expect((await app.putBack(pickerUser, orderId)).status).toBe(200);
    await vi.waitFor(() => expect(picker.heard).toContainEqual(['queue.changed']), 5_000);
  });

  it('ignores messages from another deployment on the same Redis', async () => {
    const [buyer] = await shop.customers(1);
    const { heard } = await listen(buyer!);
    const publisher = connectRedis(api.config.REDIS_URL, api.logger, { enableOfflineQueue: true });
    const room = `customer:${buyer!.id}`;
    await createAnnouncer(publisher, 'someone-else')([room], 'order.changed', change(ID));
    await createAnnouncer(publisher, api.config.REDIS_PREFIX)([room], 'resync');
    publisher.disconnect();
    await vi.waitFor(() => expect(heard).toEqual([['resync']]));
  });
});

describe('opening a socket', () => {
  it('needs a valid session', async () => {
    const [buyer] = await shop.customers(1);
    const user = { id: buyer!.id, role: 'CUSTOMER' as const, storeId: null };
    const expired = await createAccessTokens({
      secret: api.config.JWT_SECRET,
      ttlSeconds: -5,
    }).issue(user);
    const forged = await createAccessTokens({
      secret: 'a different secret that is long enough',
      ttlSeconds: 60,
    }).issue(user);
    for (const cookie of [
      undefined,
      `${ACCESS_COOKIE}=nonsense`,
      `${ACCESS_COOKIE}=${expired}`,
      `${ACCESS_COOKIE}=${forged}`,
    ]) {
      expect(await refusal(open(cookie)), String(cookie).slice(0, 20)).toBe('UNAUTHENTICATED');
    }
  });

  it('is refused to other websites, even with a valid session', async () => {
    const [buyer] = await shop.customers(1);
    expect(await refusal(open(buyer!.cookie, { origin: 'https://evil.example' }))).toBeTruthy();
    await listen(buyer!);
  });

  it('is limited for each user on each server, however fast they come', async () => {
    const [buyer, other] = await shop.customers(2);
    const answers = await Promise.all(
      Array.from({ length: SOCKETS_PER_USER + 10 }, async () => {
        const client = open(buyer!.cookie);
        const answer = await new Promise<string>((resolve) => {
          client.once('connect', () => resolve('in'));
          client.once('connect_error', (error) => resolve(error.message));
        });
        return { client, answer };
      }),
    );
    const inside = answers.filter(({ answer }) => answer === 'in');
    expect(inside).toHaveLength(SOCKETS_PER_USER);
    const refused = answers.filter(({ answer }) => answer !== 'in');
    expect(refused.every(({ answer }) => answer === 'TOO_MANY_CONNECTIONS')).toBe(true);

    // Nobody else is affected, and closing one makes room for another.
    await listen(other!);
    await listen(buyer!, 1);
    inside[0]!.client.disconnect();
    await vi.waitFor(() => listen(buyer!), 5_000);
    expect(await refusal(open(buyer!.cookie))).toBe('TOO_MANY_CONNECTIONS');
  });

  it('lasts only as long as the session', async () => {
    const [buyer] = await shop.customers(1);
    const token = await createAccessTokens({
      secret: api.config.JWT_SECRET,
      ttlSeconds: 2,
    }).issue({ id: buyer!.id, role: 'CUSTOMER', storeId: null });
    const { client } = await listen({ cookie: `${ACCESS_COOKIE}=${token}` });
    const reason = await new Promise((resolve) => client.once('disconnect', resolve));
    expect(reason).toBe('io server disconnect');
  });
});

it('tells clients to catch up after the server lost Redis for a while', async () => {
  const [buyer] = await shop.customers(1);
  const { heard } = await listen(buyer!);
  servers[0]!.sockets.subscriber.disconnect(true);
  await vi.waitFor(() => expect(heard).toEqual([['resync']]), 5_000);

  // And live updates work again.
  await announce([`customer:${buyer!.id}`], 'order.changed', change(ID));
  await vi.waitFor(() => expect(heard).toHaveLength(2));
});
