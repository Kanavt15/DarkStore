import type { RushHour } from '@darkstore/contracts';
import { rushHours, stores, type Database } from '@darkstore/db';
import { and, desc, eq, gt, sql } from 'drizzle-orm';
import { createSimulatedPeople } from './people';

/** Enough to fill the board and the floor, and over soon enough to watch it recover. */
export const RUSH_HOUR = { seconds: 120, orders: 40 };

const isRunning = (storeId: string) =>
  and(eq(rushHours.storeId, storeId), gt(rushHours.endsAt, sql`now()`));

export async function currentRushHour(db: Database, storeId: string): Promise<RushHour | null> {
  const [row] = await db
    .select()
    .from(rushHours)
    .where(isRunning(storeId))
    .orderBy(desc(rushHours.endsAt))
    .limit(1);
  if (!row) return null;
  const { endsAt, sentOrders, plannedOrders } = row;
  return { endsAt: endsAt.toISOString(), sentOrders, plannedOrders };
}

/** Starts one, unless one is running already. The worker does the rest. */
export async function startRushHour(
  db: Database,
  { storeId, managerId }: { storeId: string; managerId: string },
): Promise<void> {
  await db.transaction(async (tx) => {
    // Two managers may press the button together; the second then finds the first one's.
    await tx
      .select({ id: stores.id })
      .from(stores)
      .where(eq(stores.id, storeId))
      .for('no key update');
    const [running] = await tx.select().from(rushHours).where(isRunning(storeId)).limit(1);
    if (running) return;

    await createSimulatedPeople(tx, storeId);
    await tx.insert(rushHours).values({
      storeId,
      startedBy: managerId,
      endsAt: sql`now() + ${RUSH_HOUR.seconds} * interval '1 second'`,
      plannedOrders: RUSH_HOUR.orders,
    });
  });
}

/** Sends in no more orders. Those already placed are still picked and delivered. */
export async function stopRushHour(db: Database, storeId: string): Promise<void> {
  await db
    .update(rushHours)
    .set({ endsAt: sql`now()` })
    .where(isRunning(storeId));
}
