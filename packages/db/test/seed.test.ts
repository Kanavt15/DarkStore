import { isWalkable, type Cell } from '@darkstore/contracts';
import { count, eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import {
  categories,
  inventory,
  products,
  shelves,
  stockMovements,
  stores,
  users,
} from '../src/index';
import { verifyPassword } from '../src/passwords';
import { seedDatabase } from '../src/seed/index';
import { planShelves, storeLayout } from '../src/seed/layout';
import { createTestDatabase, type TestDatabase } from '../src/testing';

let database: TestDatabase;

beforeAll(async () => {
  database = await createTestDatabase(inject('templateDatabase'));
  await seedDatabase(database.db, { demoPassword: 'first-password' });
});
afterAll(() => database.destroy());

async function countRows(table: typeof stores | typeof products | typeof users | typeof shelves) {
  const [row] = await database.db.select({ total: count() }).from(table);
  return row!.total;
}

describe('store layout', () => {
  it('lets a picker walk from the packing station to every shelf', () => {
    const start: Cell = { x: 3, y: 14 };
    expect(storeLayout.rows[start.y]![start.x]).toBe('P');

    const key = ({ x, y }: Cell) => `${x},${y}`;
    const reached = new Set([key(start)]);
    const queue = [start];
    for (let cell = queue.shift(); cell; cell = queue.shift()) {
      const { x, y } = cell;
      const neighbours = [
        { x: x + 1, y },
        { x: x - 1, y },
        { x, y: y + 1 },
        { x, y: y - 1 },
      ];
      for (const next of neighbours) {
        if (isWalkable(storeLayout, next) && !reached.has(key(next))) {
          reached.add(key(next));
          queue.push(next);
        }
      }
    }

    const plan = planShelves();
    expect(plan).toHaveLength(100);
    expect(plan.filter((shelf) => !reached.has(key(shelf.access)))).toEqual([]);
  });
});

describe('seed', () => {
  it('creates one store, 200 products and three demo users', async () => {
    expect(await countRows(stores)).toBe(1);
    expect(await countRows(products)).toBe(200);
    expect(await countRows(users)).toBe(3);
    const roles = await database.db.select({ role: users.role }).from(users).orderBy(users.role);
    expect(roles.map((row) => row.role)).toEqual(['CUSTOMER', 'PICKER', 'MANAGER']);
  });

  it('keeps chilled and frozen products in the cold room, and nothing else', async () => {
    const rows = await database.db
      .select({ slug: categories.slug, x: shelves.x })
      .from(inventory)
      .innerJoin(products, eq(products.id, inventory.productId))
      .innerJoin(categories, eq(categories.id, products.categoryId))
      .innerJoin(shelves, eq(shelves.id, inventory.shelfId));
    expect(rows).toHaveLength(200);
    const misplaced = rows.filter(
      ({ slug, x }) => ['dairy-eggs', 'frozen'].includes(slug) !== x > 20,
    );
    expect(misplaced).toEqual([]);
  });

  it('writes an opening ledger that adds up to the stock on hand', async () => {
    const mismatches = await database.db
      .select({ productId: inventory.productId })
      .from(inventory)
      .leftJoin(stockMovements, eq(stockMovements.productId, inventory.productId))
      .groupBy(inventory.storeId, inventory.productId)
      .having(sql`coalesce(sum(${stockMovements.deltaOnHand}), 0) <> ${inventory.onHand}`);
    expect(mismatches).toEqual([]);
  });

  it('can run again without duplicating rows or resetting stock', async () => {
    const [target] = await database.db.select().from(inventory).limit(1);
    const match = eq(inventory.productId, target!.productId);
    await database.db.update(inventory).set({ onHand: 777 }).where(match);

    await seedDatabase(database.db, { demoPassword: 'second-password' });

    expect(await countRows(products)).toBe(200);
    expect(await countRows(shelves)).toBe(100);
    const [after] = await database.db.select().from(inventory).where(match);
    expect(after!.onHand).toBe(777);

    const [user] = await database.db.select().from(users).limit(1);
    expect(await verifyPassword(user!.passwordHash, 'second-password')).toBe(true);
    expect(await verifyPassword(user!.passwordHash, 'first-password')).toBe(false);
  });
});
