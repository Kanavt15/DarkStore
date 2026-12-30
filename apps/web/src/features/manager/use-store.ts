'use client';

import {
  managerOverviewSchema,
  restockPlanSchema,
  stockListSchema,
  type RestockRequest,
} from '@darkstore/contracts';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useRef } from 'react';
import { useFallbackPolling } from '@/features/realtime/realtime-provider';
import { apiJson } from '@/lib/api';

const OVERVIEW_KEY = ['manager', 'overview'];
const RESTOCK_KEY = ['manager', 'restock'];

export function useOverview() {
  return useQuery({
    queryKey: OVERVIEW_KEY,
    queryFn: () => apiJson('/api/manager/overview', managerOverviewSchema),
    refetchInterval: useFallbackPolling(),
  });
}

export function useStock() {
  return useQuery({
    queryKey: ['manager', 'stock'],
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
  const attempt = useRef<{ id: string; items: string }>(undefined);

  /** Sending the same units again after a failure keeps the ID, so they are added once. */
  function idFor(items: RestockRequest['items']): string {
    const text = JSON.stringify(items);
    if (attempt.current?.items !== text) {
      attempt.current = { id: crypto.randomUUID(), items: text };
    }
    return attempt.current.id;
  }

  return useMutation({
    mutationFn: (items: RestockRequest['items']) =>
      apiJson(`/api/manager/deliveries/${idFor(items)}`, restockPlanSchema, {
        method: 'PUT',
        body: { items },
      }),
    onSuccess: async (plan) => {
      attempt.current = undefined;
      // A refresh that began before the delivery would bring the old list back.
      await client.cancelQueries({ queryKey: RESTOCK_KEY });
      client.setQueryData(RESTOCK_KEY, plan);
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
