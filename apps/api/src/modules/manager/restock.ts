import type { RestockItem, RestockPlan, RestockRequest } from '@darkstore/contracts';
import { restocks, type Database } from '@darkstore/db';
import { HttpError } from '../../platform/errors';
import { recordFloorEvent } from '../events/outbox';
import { FORECAST_HOURS, type Forecaster } from '../forecast/forecaster';
import { HOUR_MS } from '../forecast/provider';
import { suggestRestock } from '../forecast/suggest';
import { addDelivery } from '../inventory/stock';
import { listStock } from './stock';
import { requireStore } from './store';

/** What to bring in, given the stock right now and what the next day is expected to sell. */
export async function planRestock(
  db: Database,
  forecast: Forecaster,
  storeId: string,
): Promise<RestockPlan> {
  const [store, stock, demand] = await Promise.all([
    requireStore(db, storeId),
    listStock(db, storeId),
    forecast(storeId),
  ]);
  const from = demand.from.getTime();
  const now = Date.now();

  const items = stock.flatMap((item): RestockItem[] => {
    const hourly = demand.units.get(item.productId) ?? [];
    const available = item.onHand - item.reserved;
    const need = suggestRestock({ available, threshold: item.threshold }, hourly);
    const { expectedUnits, suggestedUnits, emptyInHours } = need;
    if (suggestedUnits === 0) return [];
    // The first hour of the forecast has already begun, so the moment can lie in the past.
    const emptyAt =
      emptyInHours === null
        ? null
        : new Date(Math.max(now, from + emptyInHours * HOUR_MS)).toISOString();
    return [{ ...item, expectedUnits, suggestedUnits, emptyAt }];
  });
  // ISO times sort as text. Whatever lasts the day comes after everything that does not.
  const urgency = (item: RestockItem) => item.emptyAt ?? '9';
  items.sort((a, b) =>
    urgency(a) === urgency(b)
      ? b.suggestedUnits - a.suggestedUnits
      : urgency(a) < urgency(b)
        ? -1
        : 1,
  );

  const hourlyUnits = Array.from({ length: FORECAST_HOURS }, (_, hour) =>
    [...demand.units.values()].reduce((total, units) => total + units[hour]!, 0),
  );
  return {
    store,
    forecast: {
      source: demand.source,
      from: demand.from.toISOString(),
      hourlyUnits,
      includesDemoHistory: demand.includesDemoHistory,
    },
    items,
  };
}

/** Puts a delivery on the shelves. The same delivery sent again changes nothing. */
export async function receiveDelivery(
  db: Database,
  delivery: { id: string; storeId: string; managerId: string },
  { items }: RestockRequest,
): Promise<void> {
  await db.transaction(async (tx) => {
    const [isNew] = await tx
      .insert(restocks)
      .values(delivery)
      .onConflictDoNothing()
      .returning({ id: restocks.id });
    if (!isNew) return;
    if (!(await addDelivery(tx, delivery, items))) {
      throw new HttpError(404, 'PRODUCT_NOT_FOUND', 'Your store does not sell one of these');
    }
    await recordFloorEvent(tx, 'stock.changed', delivery.storeId);
  });
}
