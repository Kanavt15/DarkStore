import { createServer, type RequestListener } from 'node:http';
import type { AddressInfo } from 'node:net';
import { hourlyDemand, inventory } from '@darkstore/db';
import { asc } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { createForecaster } from '../src/modules/forecast/forecaster';
import { loadHistory } from '../src/modules/forecast/history';
import { movingAverage } from '../src/modules/forecast/moving-average';
import { HOUR_MS, type ForecastProvider } from '../src/modules/forecast/provider';
import { createStockSense } from '../src/modules/forecast/stocksense';
import { suggestRestock } from '../src/modules/forecast/suggest';
import { startTestApp, type TestApp } from './helpers';

const NOON = Date.parse('2026-12-20T12:00:00Z');
const from = new Date(0);

describe('the moving average', () => {
  const forecast = async (units: number[], hours = 24) =>
    (
      await movingAverage.forecast(
        { from, hours: units.length, units: new Map([['x', units]]) },
        hours,
      )
    ).get('x')!;

  it('expects the same hour of earlier days, so daily peaks stay where they are', async () => {
    const day = (peak: number) => Array.from({ length: 24 }, (_, hour) => (hour === 18 ? peak : 1));
    const expected = await forecast([...day(10), ...day(20), ...day(60)]);
    expect(expected[18]).toBe(30);
    expect(expected.filter((_, hour) => hour !== 18)).toEqual(Array<number>(23).fill(1));
  });

  it('lines hours up when the history does not start at midnight or fill whole days', async () => {
    // 30 hours: the first six hours of the clock were seen twice.
    const expected = await forecast(Array.from({ length: 30 }, (_, hour) => hour));
    expect(expected[0]).toBe(6);
    expect(expected[17]).toBe(23);
    expect(expected[18]).toBe((0 + 24) / 2);
    expect(expected[23]).toBe((5 + 29) / 2);
  });

  it('expects nothing of an hour it has never seen', async () => {
    expect(await forecast([5, 5])).toEqual([...Array<number>(22).fill(0), 5, 5]);
    expect(await forecast([])).toEqual(Array(24).fill(0));
  });

  it('can look further ahead than a day', async () => {
    const expected = await forecast(
      Array.from({ length: 24 }, (_, hour) => hour),
      48,
    );
    expect(expected.slice(24)).toEqual(expected.slice(0, 24));
  });
});

describe('the suggestion', () => {
  const hourly = [2, 2, 2, 2];

  it('covers what will sell and leaves the shelf above its alert level', () => {
    const need = suggestRestock({ available: 6, threshold: 5 }, hourly);
    expect(need).toEqual({ expectedUnits: 8, suggestedUnits: 8, emptyInHours: 3 });
    expect(6 + need.suggestedUnits - need.expectedUnits).toBe(5 + 1);
  });

  it('is nothing while the stock lasts', () => {
    const plenty = { expectedUnits: 8, suggestedUnits: 0, emptyInHours: null };
    expect(suggestRestock({ available: 14, threshold: 5 }, hourly)).toEqual(plenty);
    expect(suggestRestock({ available: 13, threshold: 5 }, hourly).suggestedUnits).toBe(1);
  });

  it('tops up a product that is low already, even if none is expected to sell', () => {
    expect(suggestRestock({ available: 3, threshold: 5 }, [])).toEqual({
      expectedUnits: 0,
      suggestedUnits: 3,
      emptyInHours: null,
    });
  });

  it('knows when the shelf will be empty', () => {
    const emptyIn = (available: number, units: number[]) =>
      suggestRestock({ available, threshold: 0 }, units).emptyInHours;
    expect(emptyIn(0, [])).toBe(0);
    expect(emptyIn(3, hourly)).toBe(1.5);
    expect(emptyIn(8, hourly)).toBe(4);
    expect(emptyIn(9, hourly)).toBeNull();
    // Nothing sells at night, so it lasts until the morning.
    expect(emptyIn(1, [0, 0, 4])).toBe(2.25);
  });

  it('stays a number when fractions add up to exactly what is on the shelf', () => {
    // Averages over two weeks are fourteenths, which floating point cannot hold exactly.
    for (let units = 1; units < 14; units++) {
      const quietEvening = [...Array<number>(14).fill(units / 14), 0, 0, 0];
      const { emptyInHours } = suggestRestock({ available: units, threshold: 0 }, quietEvening);
      expect(emptyInHours, `${units} fourteenths`).toBeCloseTo(14, 6);
    }
  });

  it('does not round a sum of fractions up to one unit too many', () => {
    const tenths = Array<number>(30).fill(0.1);
    expect(tenths.reduce((a, b) => a + b)).toBeGreaterThan(3);
    expect(suggestRestock({ available: 0, threshold: 0 }, tenths).suggestedUnits).toBe(3 + 1);
    expect(suggestRestock({ available: 0, threshold: 0 }, [0.2]).suggestedUnits).toBe(1 + 1);
  });
});

describe('forecasting for a store', () => {
  let api: TestApp;
  let milk: string;
  let bread: string;
  const closers: (() => void)[] = [];
  beforeAll(async () => {
    api = await startTestApp();
    const rows = await api.db.select().from(inventory).orderBy(asc(inventory.productId)).limit(2);
    [milk, bread] = rows.map((row) => row.productId) as [string, string];
    const sold = (
      productId: string,
      hoursAgo: number,
      units: number,
      source: 'SEED' | 'ORDERS',
    ) => ({
      storeId: api.storeId,
      productId,
      hour: new Date(NOON - hoursAgo * HOUR_MS),
      source,
      units,
    });
    await api.db.insert(hourlyDemand).values([
      sold(milk, 48, 2, 'ORDERS'),
      sold(milk, 24, 3, 'ORDERS'),
      sold(milk, 24, 1, 'SEED'),
      sold(bread, 23, 8, 'ORDERS'),
      // Still going on at noon, and long ago.
      sold(milk, 0, 100, 'ORDERS'),
      sold(milk, 14 * 24 + 1, 100, 'ORDERS'),
    ]);
  });
  afterEach(() => closers.splice(0).forEach((close) => void close()));
  afterAll(() => api.stop());

  /** Stands in for StockSense, which does not exist yet. */
  async function standIn(answer: RequestListener) {
    const server = createServer(answer).listen(0, '127.0.0.1');
    await new Promise((done) => server.once('listening', done));
    closers.push(() => {
      server.closeAllConnections();
      server.close();
    });
    return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  }
  const answering = (body: unknown, status = 200) =>
    standIn((_req, res) => res.writeHead(status).end(JSON.stringify(body)));
  const forecasterWith = (provider?: ForecastProvider, now = () => NOON + 60_000) =>
    createForecaster({ db: api.db, logger: api.logger, provider, now });
  const flat = (units: number) => Array<number>(24).fill(units);

  it('reads finished hours of the last two weeks, from the first sale on', async () => {
    const history = await loadHistory(api.db, api.storeId, new Date(NOON));
    expect(history).toMatchObject({ hours: 48, from: new Date(NOON - 48 * HOUR_MS) });
    const milkSold = Array<number>(48).fill(0);
    milkSold[0] = 2;
    milkSold[24] = 4;
    const breadSold = Array<number>(48).fill(0);
    breadSold[25] = 8;
    expect(history.units).toEqual(
      new Map([
        [milk, milkSold],
        [bread, breadSold],
      ]),
    );
    expect(history.includesDemoHistory).toBe(true);
  });

  it('has no history for a store that never sold anything', async () => {
    const history = await loadHistory(api.db, crypto.randomUUID(), new Date(NOON));
    expect(history).toMatchObject({ hours: 0, units: new Map(), includesDemoHistory: false });
  });

  it('uses the moving average when there is no other service', async () => {
    const forecast = await forecasterWith()(api.storeId);
    expect(forecast).toMatchObject({ source: 'MOVING_AVERAGE', from: new Date(NOON) });
    expect(forecast.units.get(milk)).toEqual([3, ...flat(0).slice(1)]);
    expect(forecast.units.get(bread)).toEqual([0, 4, ...flat(0).slice(2)]);
  });

  it('sends StockSense the history and uses its answer', async () => {
    let asked: unknown;
    const url = await standIn((req, res) => {
      let body = '';
      req.on('data', (chunk) => (body += chunk));
      req.on('end', () => {
        asked = { method: req.method, url: req.url, body: JSON.parse(body) as unknown };
        const products = [milk, bread].map((productId) => ({ productId, units: flat(0.5) }));
        res.end(JSON.stringify({ products }));
      });
    });
    const forecast = await forecasterWith(createStockSense(`${url}/`))(api.storeId);
    expect(forecast.source).toBe('STOCKSENSE');
    expect(forecast.units.get(milk)).toEqual(flat(0.5));
    const history = await loadHistory(api.db, api.storeId, new Date(NOON));
    expect(asked).toEqual({
      method: 'POST',
      url: '/forecast',
      body: {
        from: history.from.toISOString(),
        hours: 24,
        products: expect.arrayContaining([
          { productId: milk, units: history.units.get(milk) },
          { productId: bread, units: history.units.get(bread) },
        ]) as unknown,
      },
    });
  });

  it.each<[string, () => Promise<string>]>([
    [
      'is not running',
      async () => {
        const url = await answering({});
        closers.splice(0).forEach((close) => void close());
        return url;
      },
    ],
    ['reports an error', () => answering({ products: [] }, 500)],
    ['does not answer in time', () => standIn(() => {})],
    ['answers with something else', () => answering({ hello: 'world' })],
    ['leaves out a product', () => answering({ products: [{ productId: milk, units: flat(1) }] })],
    [
      'leaves out an hour',
      () =>
        answering({
          products: [
            { productId: milk, units: flat(1) },
            { productId: bread, units: flat(1).slice(1) },
          ],
        }),
    ],
    [
      'expects negative sales',
      () =>
        answering({ products: [milk, bread].map((id) => ({ productId: id, units: flat(-1) })) }),
    ],
  ])('falls back to the moving average when StockSense %s', async (_problem, start) => {
    const forecast = await forecasterWith(createStockSense(await start(), 200))(api.storeId);
    expect(forecast.source).toBe('MOVING_AVERAGE');
    expect(forecast.units.get(milk)![0]).toBe(3);
  });

  describe('keeping an answer', () => {
    let time: number;
    const calls = vi.fn<ForecastProvider['forecast']>();
    let ask: () => Promise<{ source: string }>;
    const works = () => Promise.resolve(new Map([[milk, flat(1)]]));
    const fails = () => Promise.reject(new Error('down'));
    const start = (behaviour: ForecastProvider['forecast']) => {
      time = NOON + 60_000;
      calls.mockReset().mockImplementation(behaviour);
      const forecaster = forecasterWith({ name: 'STOCKSENSE', forecast: calls }, () => time);
      ask = () => forecaster(api.storeId);
    };

    it('asks once for requests that come together, and again after five minutes', async () => {
      start(works);
      await Promise.all([ask(), ask(), ask()]);
      time += 4 * 60_000;
      await ask();
      expect(calls).toHaveBeenCalledTimes(1);
      time += 2 * 60_000;
      await ask();
      expect(calls).toHaveBeenCalledTimes(2);
    });

    it('starts over when an hour ends', async () => {
      start(works);
      time = NOON + HOUR_MS - 1_000;
      await ask();
      time += 2_000;
      await ask();
      expect(calls).toHaveBeenCalledTimes(2);
    });

    it('leaves a service that is down alone for a minute, then tries it again', async () => {
      start(fails);
      expect((await ask()).source).toBe('MOVING_AVERAGE');
      time += 50_000;
      await ask();
      expect(calls).toHaveBeenCalledTimes(1);
      calls.mockImplementation(works);
      time += 20_000;
      expect((await ask()).source).toBe('STOCKSENSE');
    });

    it('does not keep a failure to read the history', async () => {
      const loads = vi.spyOn(api.db, 'select').mockImplementationOnce(() => {
        throw new Error('Postgres is away');
      });
      start(works);
      await expect(ask()).rejects.toThrow('Postgres is away');
      expect((await ask()).source).toBe('STOCKSENSE');
      loads.mockRestore();
    });
  });
});
