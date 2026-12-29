/** Fixed value lists shared by the database enums, the API and the web app. */

export const ROLES = ['CUSTOMER', 'PICKER', 'MANAGER'] as const;
export type Role = (typeof ROLES)[number];

export const ORDER_STATUSES = [
  'PENDING_PAYMENT',
  'PAID',
  'PICKING',
  'PACKED',
  'OUT_FOR_DELIVERY',
  'DELIVERED',
  'CANCELLED',
  'EXPIRED',
  'REFUNDED',
] as const;
export type OrderStatus = (typeof ORDER_STATUSES)[number];

/**
 * HELD: stock set aside while the customer pays; can expire.
 * COMMITTED: paid for, waiting to be picked.
 * CONSUMED: the picker has resolved the item, so it has left the shelf.
 * RELEASED: given back after an expiry or cancellation.
 */
export const RESERVATION_STATUSES = ['HELD', 'COMMITTED', 'CONSUMED', 'RELEASED'] as const;
export type ReservationStatus = (typeof RESERVATION_STATUSES)[number];
