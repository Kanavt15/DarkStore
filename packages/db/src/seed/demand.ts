import type { Database } from '../client';
import { hourlyDemand, inventory, products } from '../schema/index';
import { eq, sql } from 'drizzle-orm';

const HOUR_MS = 60 * 60 * 1000;
const HISTORY_DAYS = 14;

/** India is five and a half hours ahead of UTC, all year. */
const LOCAL_OFFSET_HOURS = 5.5;
/** How busy each local hour is, from midnight: a morning peak and a larger evening one. */
const BUSYNESS = [
  1, 0, 0, 0, 0, 1, 3, 6, 8, 7, 5, 4, 5, 5, 4, 4, 5, 7, 10, 12, 11, 8, 5, 2,
] as const;
const BUSYNESS_PER_DAY = BUSYNESS.reduce<number>((total, share) => total + share, 0);

/** A number from 0 to 1 that depends only on the text (FNV-1a), so every run agrees. */
function chance(text: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    hash = Math.imul(hash ^ text.charCodeAt(i), 0x01000193);
  }
  hash = Math.imul(hash ^ (hash >>> 15), 0x2c1b3c6d);
  return ((hash ^ (hash >>> 13)) >>> 0) / 2 ** 32;
}

/** Most products sell a few units a day, and a few sell a lot. */
const unitsPerDay = (sku: string) => 2 + 30 * chance(sku) ** 3;

/** Made-up units of one product sold in one hour. */
export function demandAt(sku: string, hour: number): number {
  const localHour = Math.floor((hour / HOUR_MS + LOCAL_OFFSET_HOURS) % 24);
  const expected = (unitsPerDay(sku) * BUSYNESS[localHour]!) / BUSYNESS_PER_DAY;
  // Rounded up or down by chance, so small numbers still add up to the right total.
  return Math.floor(expected * (0.5 + chance(`${sku} ${hour} size`)) + chance(`${sku} ${hour}`));
}

/**
 * Two weeks of made-up sales, so that a new demo store has something to forecast from.
 * They are marked SEED and kept apart from sales that happened. Running it again only
 * adds the hours since the last run.
 */
export async function seedDemandHistory(db: Database, options: { now?: Date } = {}) {
  const thisHour = Math.floor((options.now ?? new Date()).getTime() / HOUR_MS) * HOUR_MS;
  const stocked = await db
    .select({ storeId: inventory.storeId, productId: products.id, sku: products.sku })
    .from(inventory)
    .innerJoin(products, eq(products.id, inventory.productId));

  const rows: { storeId: string; productId: string; hour: string; units: number }[] = [];
  for (const { storeId, productId, sku } of stocked) {
    for (let back = HISTORY_DAYS * 24; back > 0; back--) {
      const hour = thisHour - back * HOUR_MS;
      const units = demandAt(sku, hour);
      if (units > 0) {
        rows.push({ storeId, productId, hour: new Date(hour).toISOString(), units });
      }
    }
  }
  // One array per column. As separate values, this many rows take a hundred thousand parameters.
  const column = (name: keyof (typeof rows)[number]) => sql.param(rows.map((row) => row[name]));
  await db.execute(sql`
    INSERT INTO ${hourlyDemand} (store_id, product_id, hour, source, units)
    SELECT store_id, product_id, hour, 'SEED', units
    FROM unnest(
      ${column('storeId')}::uuid[],
      ${column('productId')}::uuid[],
      ${column('hour')}::timestamptz[],
      ${column('units')}::int[]
    ) AS made_up (store_id, product_id, hour, units)
    ON CONFLICT DO NOTHING`);
  return { rows: rows.length, units: rows.reduce((total, row) => total + row.units, 0) };
}
