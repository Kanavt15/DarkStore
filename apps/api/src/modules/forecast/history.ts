import { hourlyDemand, type Database } from '@darkstore/db';
import { and, eq, gte, lt, sql } from 'drizzle-orm';
import { HOUR_MS, type DemandHistory } from './provider';

const HISTORY_DAYS = 14;

/** Reads finished hours only: the current one would look like a slump until it is over. */
export async function loadHistory(
  db: Database,
  storeId: string,
  thisHour: Date,
): Promise<DemandHistory & { includesDemoHistory: boolean }> {
  const earliest = new Date(thisHour.getTime() - HISTORY_DAYS * 24 * HOUR_MS);
  const rows = await db
    .select({
      productId: hourlyDemand.productId,
      hour: hourlyDemand.hour,
      units: sql<number>`sum(${hourlyDemand.units})`.mapWith(Number),
      isDemo: sql<boolean>`bool_or(${hourlyDemand.source} = 'SEED')`,
    })
    .from(hourlyDemand)
    .where(
      and(
        eq(hourlyDemand.storeId, storeId),
        gte(hourlyDemand.hour, earliest),
        lt(hourlyDemand.hour, thisHour),
      ),
    )
    .groupBy(hourlyDemand.productId, hourlyDemand.hour);

  // A store that opened three days ago has three days of history, not two weeks of mostly zero.
  const from = rows.reduce((first, { hour }) => (hour < first ? hour : first), thisHour);
  const hours = (thisHour.getTime() - from.getTime()) / HOUR_MS;
  const units = new Map<string, number[]>();
  for (const row of rows) {
    const list = units.get(row.productId) ?? new Array<number>(hours).fill(0);
    list[(row.hour.getTime() - from.getTime()) / HOUR_MS] = row.units;
    units.set(row.productId, list);
  }
  return { from, hours, units, includesDemoHistory: rows.some((row) => row.isDemo) };
}
