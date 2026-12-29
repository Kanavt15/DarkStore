'use client';

import { orderDetailSchema, orderListSchema } from '@darkstore/contracts';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiJson } from '@/lib/api';
import { isFinal } from './status';

const orderKey = (id: string) => ['orders', id] as const;
const REFRESH_MS = 3_000;

export function useOrders() {
  return useQuery({
    queryKey: ['orders'],
    queryFn: () => apiJson('/api/orders', orderListSchema),
    staleTime: 0,
  });
}

export function useOrder(id: string) {
  return useQuery({
    queryKey: orderKey(id),
    queryFn: () => apiJson(`/api/orders/${id}`, orderDetailSchema),
    // Asks again while something can still change: the status, or a refund on its way.
    refetchInterval: ({ state: { data } }) => {
      if (!data) return false;
      const isSettled = isFinal(data.status) && data.payment.refundPendingPaise === 0;
      return isSettled ? false : REFRESH_MS;
    },
  });
}

export function useCancelOrder(id: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: () => apiJson(`/api/orders/${id}/cancel`, orderDetailSchema, { method: 'POST' }),
    onSuccess: (order) => client.setQueryData(orderKey(id), order),
    onError: () => client.invalidateQueries({ queryKey: orderKey(id) }),
  });
}

export function useRefreshOrder(id: string) {
  const client = useQueryClient();
  return () => client.invalidateQueries({ queryKey: orderKey(id) });
}
