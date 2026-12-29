'use client';

import { checkoutResponseSchema, type CheckoutRequest } from '@darkstore/contracts';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useRouter } from 'next/navigation';
import { useRef } from 'react';
import { z } from 'zod';
import { ApiError, apiJson } from '@/lib/api';
import { CART_KEY } from './use-cart';

const existingOrderSchema = z.object({ orderId: z.uuid() });

/** Places the order, then moves to its page to pay. */
export function useCheckout() {
  const client = useQueryClient();
  const router = useRouter();
  const attempt = useRef<{ key: string; request: string }>(undefined);

  /** Repeating an identical request reuses its key, so an impatient retry orders once. */
  function keyFor(request: CheckoutRequest): string {
    const text = JSON.stringify(request);
    if (attempt.current?.request !== text) {
      attempt.current = { key: crypto.randomUUID(), request: text };
    }
    return attempt.current.key;
  }

  return useMutation({
    mutationFn: async (request: CheckoutRequest): Promise<string> => {
      try {
        const { orderId } = await apiJson('/api/checkout', checkoutResponseSchema, {
          method: 'POST',
          body: request,
          headers: { 'Idempotency-Key': keyFor(request) },
        });
        return orderId;
      } catch (error) {
        // The order was saved but something after it failed: carry on from its own page.
        const existing = existingOrderSchema.safeParse(
          error instanceof ApiError ? error.details : undefined,
        );
        if (existing.success) return existing.data.orderId;
        throw error;
      }
    },
    onSuccess: (orderId) => {
      router.push(`/shop/orders/${orderId}`);
      void client.invalidateQueries({ queryKey: CART_KEY });
      void client.invalidateQueries({ queryKey: ['products'] });
    },
    // Stock or prices moved, so show what is true now.
    onError: () => client.invalidateQueries({ queryKey: CART_KEY }),
  });
}
