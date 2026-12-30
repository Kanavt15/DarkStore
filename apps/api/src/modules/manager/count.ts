import type { StockCount } from '@darkstore/contracts';
import { stockCounts, type Database } from '@darkstore/db';
import { and, eq } from 'drizzle-orm';
import { HttpError } from '../../platform/errors';
import { recordFloorEvent } from '../events/outbox';
import { correctStock, lockProduct } from '../inventory/stock';

/**
 * Saves what a manager counted on a shelf and corrects the books. Returns how many promised
 * units are not there. The same count sent again gets the same answer and changes nothing,
 * whatever has been sold since.
 */
export async function saveCount(
  db: Database,
  { id, storeId, managerId }: { id: string; storeId: string; managerId: string },
  { productId, counted }: StockCount,
): Promise<number> {
  return db.transaction(async (tx) => {
    // Locked before anything else, so two counts of one product take turns.
    if (!(await lockProduct(tx, { storeId, productId }))) {
      throw new HttpError(404, 'PRODUCT_NOT_FOUND', 'Your store does not sell this');
    }
    const [earlier] = await tx
      .select({ shortBy: stockCounts.shortBy })
      .from(stockCounts)
      .where(
        and(
          eq(stockCounts.id, id),
          eq(stockCounts.storeId, storeId),
          eq(stockCounts.productId, productId),
        ),
      );
    if (earlier) return earlier.shortBy;

    const shortBy = await correctStock(tx, { storeId, productId, actorId: managerId }, counted);
    const saved = await tx
      .insert(stockCounts)
      .values({ id, storeId, productId, managerId, counted, shortBy })
      .onConflictDoNothing()
      .returning({ id: stockCounts.id });
    if (saved.length === 0) {
      throw new HttpError(409, 'COUNT_ID_USED', 'This ID belongs to another count');
    }
    await recordFloorEvent(tx, 'stock.changed', storeId);
    return shortBy;
  });
}
