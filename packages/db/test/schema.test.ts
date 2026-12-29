import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { inventory, orderEvents, orders, pickBatches, users } from '../src/index';
import { demoUsers, seedDatabase } from '../src/seed/index';
import { createTestDatabase, type TestDatabase } from '../src/testing';

let database: TestDatabase;
let storeId: string;
let customerId: string;
let pickerId: string;

beforeAll(async () => {
  database = await createTestDatabase(inject('templateDatabase'));
  ({ storeId } = await seedDatabase(database.db, { demoPassword: 'test-password' }));
  const rows = await database.db.select().from(users);
  customerId = rows.find((user) => user.role === 'CUSTOMER')!.id;
  pickerId = rows.find((user) => user.role === 'PICKER')!.id;
});
afterAll(() => database.destroy());

/** Runs a statement and returns the name of the constraint that rejected it. */
async function violatedConstraint(statement: PromiseLike<unknown>): Promise<string | undefined> {
  try {
    await statement;
  } catch (error) {
    const cause = (error as { cause?: { constraint?: string } }).cause;
    return cause?.constraint ?? `unexpected error: ${String(error)}`;
  }
  return undefined;
}

const newOrder = () => ({
  storeId,
  customerId,
  subtotalPaise: 10_000,
  deliveryFeePaise: 2_500,
  totalPaise: 12_500,
  deliveryAddress: { name: 'A', phone: '0', line1: 'B', pincode: '560038' },
  reservationExpiresAt: new Date(),
});

describe('database constraints', () => {
  it.each([
    ['negative stock', sql`on_hand = -1, reserved = 0`, 'inventory_on_hand_not_negative'],
    ['negative reservations', sql`reserved = -1`, 'inventory_reserved_not_negative'],
    ['overselling', sql`reserved = on_hand + 1`, 'inventory_reserved_within_on_hand'],
  ])('rejects %s', async (_label, change, constraint) => {
    const [row] = await database.db.select().from(inventory).limit(1);
    const update = database.db.execute(
      sql`UPDATE inventory SET ${change} WHERE product_id = ${row!.productId}`,
    );
    expect(await violatedConstraint(update)).toBe(constraint);
  });

  it('rejects an order whose total does not add up', async () => {
    const insert = database.db.insert(orders).values({ ...newOrder(), totalPaise: 12_499 });
    expect(await violatedConstraint(insert)).toBe('orders_amounts_valid');
  });

  it('records each order version once', async () => {
    const [order] = await database.db.insert(orders).values(newOrder()).returning();
    const event = {
      orderId: order!.id,
      version: 1,
      toStatus: 'PENDING_PAYMENT' as const,
      actorType: 'CUSTOMER' as const,
    };
    await database.db.insert(orderEvents).values(event);
    expect(await violatedConstraint(database.db.insert(orderEvents).values(event))).toBe(
      'order_events_order_version_unique',
    );
  });

  it('allows a picker one active batch at a time', async () => {
    const batch = { storeId, pickerId };
    const [first] = await database.db.insert(pickBatches).values(batch).returning();
    expect(await violatedConstraint(database.db.insert(pickBatches).values(batch))).toBe(
      'pick_batches_one_active_per_picker',
    );
    await database.db
      .update(pickBatches)
      .set({ status: 'COMPLETED' })
      .where(eq(pickBatches.id, first!.id));
    expect(await violatedConstraint(database.db.insert(pickBatches).values(batch))).toBeUndefined();
  });

  it('requires staff to belong to a store and emails to be lowercase', async () => {
    const person = { name: 'X', passwordHash: 'x' };
    expect(
      await violatedConstraint(
        database.db.insert(users).values({ ...person, email: 'a@b.test', role: 'PICKER' }),
      ),
    ).toBe('users_staff_have_store');
    expect(
      await violatedConstraint(
        database.db.insert(users).values({ ...person, email: 'A@b.test', role: 'CUSTOMER' }),
      ),
    ).toBe('users_email_lowercase');
    expect(demoUsers).toHaveLength(3);
  });
});
