'use client';

import { orderDetailSchema, orderListSchema } from '@darkstore/contracts';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useFallbackPolling } from '@/features/realtime/realtime-provider';
import { apiJson } from '@/lib/api';
import { isFinal } from './status';

const orderKey = (id: string) => ['orders', id] as const;

export function useOrders() {
  return useQuery({
    queryKey: ['orders'],
    queryFn: () => apiJson('/api/orders', orderListSchema),
    staleTime: 0,
  });
}

export function useOrder(id: string) {
  const pollMs = useFallbackPolling();
  return useQuery({
    queryKey: orderKey(id),
    queryFn: () => apiJson(`/api/orders/${id}`, orderDetailSchema),
    // Without live updates, asks again while something can still change.
    refetchInterval: ({ state: { data } }) => {
      if (!data) return false;
      const isSettled = isFinal(data.status) && data.payment.refundPendingPaise === 0;
      return isSettled ? false : pollMs;
    },
  });
}

export function useCancelOrder(id: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: () => apiJson(`/api/orders/${id}/cancel`, orderDetailSchema, { method: 'POST' }),
    onSuccess: (order) => {
      client.setQueryData(orderKey(id), order);
      void client.invalidateQueries({ queryKey: ['manager'] });
    },
    onError: () => client.invalidateQueries({ queryKey: orderKey(id) }),
  });
}

export function useRefreshOrder(id: string) {
  const client = useQueryClient();
  return () => client.invalidateQueries({ queryKey: orderKey(id) });
}
