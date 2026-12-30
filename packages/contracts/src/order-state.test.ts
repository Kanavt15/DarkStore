import { describe, expect, it } from 'vitest';
import { canTransition, ORDER_TRANSITIONS } from './order-state';
import { ORDER_STATUSES, type OrderStatus } from './statuses';

describe('order state machine', () => {
  it('allows the normal path from checkout to the door', () => {
    const path: OrderStatus[] = [
      'PENDING_PAYMENT',
      'PAID',
      'PICKING',
      'PACKED',
      'OUT_FOR_DELIVERY',
      'DELIVERED',
    ];
    for (let i = 1; i < path.length; i++) {
      expect(canTransition(path[i - 1]!, path[i]!), `${path[i - 1]} to ${path[i]}`).toBe(true);
    }
  });

  it('never leaves a finished order', () => {
    for (const status of ORDER_STATUSES) {
      expect(canTransition('DELIVERED', status)).toBe(false);
      expect(canTransition('REFUNDED', status)).toBe(false);
    }
  });

  it.each([
    ['PENDING_PAYMENT', 'PICKING'],
    ['PAID', 'EXPIRED'],
    ['PAID', 'REFUNDED'],
    ['OUT_FOR_DELIVERY', 'CANCELLED'],
    ['CANCELLED', 'PAID'],
    ['PAID', 'PAID'],
    ['PACKED', 'PAID'],
    ['PACKED', 'PICKING'],
  ] as const)('refuses %s to %s', (from, to) => {
    expect(canTransition(from, to)).toBe(false);
  });

  it('can reach every status from checkout', () => {
    const reached = new Set<OrderStatus>(['PENDING_PAYMENT']);
    for (const status of reached) {
      for (const next of ORDER_TRANSITIONS[status]) reached.add(next);
    }
    expect([...reached].sort()).toEqual([...ORDER_STATUSES].sort());
  });
});
