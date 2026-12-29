import type { Transaction } from '@darkstore/db';
import { releaseStock, returnToShelf } from '../inventory/stock';
import { lockPayment, requestFullRefund } from '../payments/apply-event';
import { closeBatchWhenDone } from '../picking/batches';
import { transitionOrder, type Actor, type LockedOrder } from './transitions';

/** Calls an order off at any point before it leaves: its stock and any money go back. */
export async function cancelOrder(
  tx: Transaction,
  order: LockedOrder,
  change: { actor: Actor; reason: string },
): Promise<LockedOrder> {
  const cancelled = await transitionOrder(tx, order, 'CANCELLED', change);
  if (order.status === 'PICKING') await closeBatchWhenDone(tx, order.batchId!, 'CANCELLED');

  const payment = await lockPayment(tx, order.id);
  if (payment.status === 'CAPTURED') await requestFullRefund(tx, payment, change.reason);

  if (order.status === 'PACKED') await returnToShelf(tx, order);
  else await releaseStock(tx, order);
  return cancelled;
}
