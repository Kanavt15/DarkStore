import type { ProductPage } from '@darkstore/contracts';
import { inventory, products } from '@darkstore/db';
import { eq } from 'drizzle-orm';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PAGE_SIZE } from '../src/modules/catalog/routes';
import { startTestApp, type TestApp } from './helpers';

let api: TestApp;
beforeAll(async () => {
  api = await startTestApp();
});
afterAll(() => api.stop());

const find = async (query: Record<string, string | number> = {}) => {
  const response = await request(api.app).get('/api/catalog/products').query(query).expect(200);
  return response.body as ProductPage;
};
const names = async (q: string) => (await find({ q })).products.map((product) => product.name);

describe('catalogue', () => {
  it('lists categories in shelf order', async () => {
    const response = await request(api.app).get('/api/catalog/categories').expect(200);
    const { categories } = response.body as { categories: { slug: string }[] };
    expect(categories).toHaveLength(10);
    expect(categories[0]!.slug).toBe('fruits-vegetables');
  });

  it('pages through every product exactly once', async () => {
    const seen: string[] = [];
    let page: number | null = 1;
    while (page) {
      const result: ProductPage = await find({ page });
      expect(result.products.length).toBeLessThanOrEqual(PAGE_SIZE);
      seen.push(...result.products.map((product) => product.id));
      page = result.nextPage;
    }
    expect(seen).toHaveLength(200);
    expect(new Set(seen).size).toBe(200);
  });

  it('filters by category', async () => {
    expect((await find({ category: 'frozen' })).products).toHaveLength(20);
    expect((await find({ category: 'nope' })).products).toEqual([]);
  });

  it('finds products by part of a name and forgives small mistakes', async () => {
    expect(await names('milk')).toContain('Toned milk');
    expect(await names('MILK')).toEqual(await names('milk'));
    expect((await names('bananna'))[0]).toBe('Bananas');
    expect((await names('tomatos'))[0]).toBe('Tomatoes');
    expect(await names('zzzz')).toEqual([]);
  });

  it('treats search text as text', async () => {
    expect(await names('%')).toEqual([]);
    expect(await names('_')).toEqual([]);
    expect(await names("'; DROP TABLE products; --")).toEqual([]);
    expect((await find()).products).toHaveLength(PAGE_SIZE);
  });

  it('shows what can be bought without giving away stock levels', async () => {
    const [bananas] = await api.db.select().from(products).where(eq(products.name, 'Bananas'));
    const setStock = (onHand: number, reserved: number) =>
      api.db
        .update(inventory)
        .set({ onHand, reserved })
        .where(eq(inventory.productId, bananas!.id));
    const maxQty = async () => (await find({ q: 'bananas' })).products[0]!.maxQty;

    await setStock(500, 0);
    expect(await maxQty()).toBe(20);
    await setStock(10, 7);
    expect(await maxQty()).toBe(3);
    await setStock(10, 10);
    expect(await maxQty()).toBe(0);

    await api.db.update(products).set({ isActive: false }).where(eq(products.id, bananas!.id));
    expect(await names('bananas')).not.toContain('Bananas');
  });
});
