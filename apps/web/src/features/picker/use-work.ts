'use client';

import { pickerWorkSchema, type PickerWork, type ResolveItem } from '@darkstore/contracts';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useFallbackPolling } from '@/features/realtime/realtime-provider';
import { apiJson } from '@/lib/api';

const WORK_KEY = ['picker-work'];

export function useWork() {
  return useQuery({
    queryKey: WORK_KEY,
    queryFn: () => apiJson('/api/picker/work', pickerWorkSchema),
    refetchInterval: useFallbackPolling(),
  });
}

/** Each action answers with the new state of the whole screen. */
function useWorkAction<Input>(request: (input: Input) => { path: string; body?: unknown }) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (input: Input): Promise<PickerWork> => {
      const { path, body } = request(input);
      return apiJson(`/api/picker/${path}`, pickerWorkSchema, { method: 'POST', body });
    },
    onSuccess: async (work) => {
      // A refresh that began before the action would bring the old state back.
      await client.cancelQueries({ queryKey: WORK_KEY });
      client.setQueryData(WORK_KEY, work);
    },
    onSettled: () => {
      void client.invalidateQueries({ queryKey: WORK_KEY });
    },
  });
}

export const useStartTrip = () =>
  useWorkAction((orderIds: string[]) => ({ path: 'trips', body: { orderIds } }));

export const usePackOrder = () =>
  useWorkAction((orderId: string) => ({ path: `orders/${orderId}/pack` }));

export const useHandBack = () =>
  useWorkAction((orderId: string) => ({ path: `orders/${orderId}/hand-back` }));

export const usePutBack = () =>
  useWorkAction((orderId: string) => ({ path: `put-backs/${orderId}/done` }));

export const useResolveItem = () =>
  useWorkAction(({ itemId, ...body }: ResolveItem & { itemId: string }) => ({
    path: `items/${itemId}/resolve`,
    body,
  }));
