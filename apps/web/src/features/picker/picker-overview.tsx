'use client';

import { pickerOverviewSchema } from '@darkstore/contracts';
import { useQuery } from '@tanstack/react-query';
import { LoadFailed, Loading } from '@/components/states';
import { StorePlan } from '@/features/store-plan/store-plan';
import { useStorePlan } from '@/features/store-plan/use-store-plan';
import { apiJson } from '@/lib/api';

export function PickerOverview() {
  const overview = useQuery({
    queryKey: ['picker-overview'],
    queryFn: () => apiJson('/api/picker/overview', pickerOverviewSchema),
  });
  const plan = useStorePlan();

  const failed = [overview, plan].find((query) => query.isError);
  if (failed?.error) {
    return <LoadFailed error={failed.error} onRetry={() => void failed.refetch()} />;
  }
  if (!overview.data || !plan.data) return <Loading label="Loading your store" className="h-96" />;

  return (
    <div className="mx-auto max-w-2xl">
      <h1 className="text-3xl font-extrabold">{overview.data.store.name}</h1>
      <p className="mt-1 text-steel">Picking is not available yet. Here is your floor.</p>
      <div className="mt-6">
        <StorePlan
          plan={plan.data}
          description="Floor plan of the store. The aisles are listed below it."
        />
      </div>
      <h2 className="mt-8 text-xl font-bold">Aisles</h2>
      <ul className="mt-3 grid grid-cols-2 gap-x-6 sm:grid-cols-3">
        {overview.data.aisles.map((aisle) => (
          <li key={aisle.aisle} className="flex items-baseline gap-3 border-t border-line py-2">
            <span className="w-6 text-2xl font-extrabold">{aisle.aisle}</span>
            <span className="text-steel">{aisle.products} products</span>
          </li>
        ))}
      </ul>
    </div>
  );
}
