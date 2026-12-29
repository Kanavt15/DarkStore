'use client';

import { storePlanSchema } from '@darkstore/contracts';
import { useQuery } from '@tanstack/react-query';
import { apiJson } from '@/lib/api';

export function useStorePlan() {
  return useQuery({
    queryKey: ['store-plan'],
    queryFn: () => apiJson('/api/store/plan', storePlanSchema),
    // Racks do not move during a shift.
    staleTime: Infinity,
  });
}
