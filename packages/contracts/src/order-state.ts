import type { OrderStatus } from './statuses';

/** Every allowed status change. Anything not listed here is refused by the server. */
export const ORDER_TRANSITIONS: Readonly<Record<OrderStatus, readonly OrderStatus[]>> = {
  PENDING_PAYMENT: ['PAID', 'EXPIRED', 'CANCELLED'],
  PAID: ['PICKING', 'CANCELLED'],
  // A picker who cannot finish hands the order back to the queue.
  PICKING: ['PACKED', 'PAID', 'CANCELLED'],
  PACKED: ['OUT_FOR_DELIVERY', 'CANCELLED'],
  OUT_FOR_DELIVERY: ['DELIVERED'],
  DELIVERED: [],
  // A late payment can revive an expired order if its stock is still there.
  EXPIRED: ['PAID', 'REFUNDED'],
  CANCELLED: ['REFUNDED'],
  REFUNDED: [],
};

export const canTransition = (from: OrderStatus, to: OrderStatus): boolean =>
  ORDER_TRANSITIONS[from].includes(to);

/** Customers can cancel until a picker starts. */
export const customerCanCancel = (status: OrderStatus): boolean =>
  status === 'PENDING_PAYMENT' || status === 'PAID';

/** Managers can cancel until the order leaves the store. */
export const managerCanCancel = (status: OrderStatus): boolean =>
  canTransition(status, 'CANCELLED');
