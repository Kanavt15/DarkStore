import type { OrderStatus } from '@darkstore/contracts';

/** What each status means to the customer. */
export const STATUS_TEXT: Record<OrderStatus, string> = {
  PENDING_PAYMENT: 'Waiting for payment',
  PAID: 'Paid',
  PICKING: 'Being picked',
  PACKED: 'Packed',
  OUT_FOR_DELIVERY: 'On its way',
  DELIVERED: 'Delivered',
  CANCELLED: 'Cancelled',
  EXPIRED: 'Not paid in time',
  REFUNDED: 'Refunded',
};

const FINAL: readonly OrderStatus[] = ['DELIVERED', 'CANCELLED', 'EXPIRED', 'REFUNDED'];
export const isFinal = (status: OrderStatus): boolean => FINAL.includes(status);

/** Paid for and not at the door yet. */
export const isOnItsWay = (status: OrderStatus): boolean =>
  status === 'PAID' || status === 'PICKING' || status === 'PACKED' || status === 'OUT_FOR_DELIVERY';
