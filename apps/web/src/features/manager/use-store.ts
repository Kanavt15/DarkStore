'use client';

import { managerOverviewSchema, stockListSchema } from '@darkstore/contracts';
import { useQuery } from '@tanstack/react-query';
import { useFallbackPolling } from '@/features/realtime/realtime-provider';
import { apiJson } from '@/lib/api';

export function useOverview() {
  return useQuery({
    queryKey: ['manager', 'overview'],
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
