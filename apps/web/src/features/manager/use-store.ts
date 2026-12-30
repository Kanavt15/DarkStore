'use client';

import {
  managerOverviewSchema,
  restockPlanSchema,
  stockCountResultSchema,
  stockListSchema,
  type RestockRequest,
  type StockCount,
} from '@darkstore/contracts';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useRef } from 'react';
import { useFallbackPolling } from '@/features/realtime/realtime-provider';
import { apiJson } from '@/lib/api';

const OVERVIEW_KEY = ['manager', 'overview'];
const RESTOCK_KEY = ['manager', 'restock'];
const STOCK_KEY = ['manager', 'stock'];

/**
 * An ID for something that must not be saved twice. Sending the same thing again after a
 * failure keeps its ID; anything else gets a new one.
 */
function useAttempt() {
  const attempt = useRef<{ id: string; text: string }>(undefined);
  return {
    idFor(body: unknown): string {
      const text = JSON.stringify(body);
      if (attempt.current?.text !== text) attempt.current = { id: crypto.randomUUID(), text };
      return attempt.current.id;
    },
    finish() {
      attempt.current = undefined;
    },
  };
}

export function useOverview() {
  return useQuery({
    queryKey: OVERVIEW_KEY,
    queryFn: () => apiJson('/api/manager/overview', managerOverviewSchema),
    refetchInterval: useFallbackPolling(),
  });
}

export function useStock() {
  return useQuery({
    queryKey: STOCK_KEY,
    queryFn: () => apiJson('/api/manager/stock', stockListSchema),
    refetchInterval: useFallbackPolling(),
  });
}

export function useRestockPlan() {
  return useQuery({
    queryKey: RESTOCK_KEY,
    queryFn: () => apiJson('/api/manager/restock', restockPlanSchema),
    refetchInterval: useFallbackPolling(),
  });
}

/** Puts units on the shelves. The answer is the plan without them. */
export function useReceiveDelivery() {
  const client = useQueryClient();
  const attempt = useAttempt();

  return useMutation({
    mutationFn: (items: RestockRequest['items']) =>
      apiJson(`/api/manager/deliveries/${attempt.idFor(items)}`, restockPlanSchema, {
        method: 'PUT',
        body: { items },
      }),
    onSuccess: async (plan) => {
      attempt.finish();
      // A refresh that began before the delivery would bring the old list back.
      await client.cancelQueries({ queryKey: RESTOCK_KEY });
      client.setQueryData(RESTOCK_KEY, plan);
    },
    onSettled: () => {
      void client.invalidateQueries({ queryKey: ['manager'] });
    },
  });
}

/** Corrects the books. The answer is the whole list, with the shelf no longer marked. */
export function useSaveCount() {
  const client = useQueryClient();
  const attempt = useAttempt();
  return useMutation({
    mutationFn: (body: StockCount) =>
      apiJson(`/api/manager/counts/${attempt.idFor(body)}`, stockCountResultSchema, {
        method: 'PUT',
        body,
      }),
    onSuccess: async ({ store, products }) => {
      attempt.finish();
      await client.cancelQueries({ queryKey: STOCK_KEY });
      client.setQueryData(STOCK_KEY, { store, products });
    },
    onSettled: () => {
      void client.invalidateQueries({ queryKey: ['manager'] });
    },
  });
}

export function useRushHour() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (change: 'start' | 'stop') =>
      apiJson(`/api/manager/rush-hour${change === 'stop' ? '/stop' : ''}`, managerOverviewSchema, {
        method: 'POST',
      }),
    onSuccess: async (overview) => {
      await client.cancelQueries({ queryKey: OVERVIEW_KEY });
      client.setQueryData(OVERVIEW_KEY, overview);
    },
  });
}
