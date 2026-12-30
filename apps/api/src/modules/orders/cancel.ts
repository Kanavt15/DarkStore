import type { Transaction } from '@darkstore/db';
import { askForRecount, releaseStock, returnToShelf } from '../inventory/stock';
import { lockPayment, requestFullRefund } from '../payments/apply-event';
import { leaveTrip } from '../picking/leave-trip';
import { askToPutBack } from '../picking/put-backs';
import { transitionOrder, type Actor, type LockedOrder } from './transitions';

/** Calls an order off at any point before it leaves: its stock and any money go back. */
export async function cancelOrder(
  tx: Transaction,
  order: LockedOrder,
  change: { actor: Actor; reason: string },
): Promise<LockedOrder> {
  const cancel = () => transitionOrder(tx, order, 'CANCELLED', change);
  const cancelled = await (order.status === 'PICKING' ? leaveTrip(tx, order, cancel) : cancel());
  await askToPutBack(tx, order);

  const payment = await lockPayment(tx, order.id);
  if (payment.status === 'CAPTURED') await requestFullRefund(tx, payment, change.reason);

  if (order.status === 'PACKED') {
    await returnToShelf(tx, order);
  } else {
    await releaseStock(tx, order);
    // Packing would have done this. What the picker did not find is missing all the same.
    await askForRecount(tx, order);
  }
  return cancelled;
}
