'use client';

import { managerOverviewSchema, type ManagerOverview as Overview } from '@darkstore/contracts';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { ShelfTag } from '@/components/shelf-tag';
import { LoadFailed, Loading } from '@/components/states';
import { StorePlan } from '@/features/store-plan/store-plan';
import { useStorePlan } from '@/features/store-plan/use-store-plan';
import { apiJson } from '@/lib/api';

const number = new Intl.NumberFormat('en-IN');

export function ManagerOverview() {
  const overview = useQuery({
    queryKey: ['manager-overview'],
    queryFn: () => apiJson('/api/manager/overview', managerOverviewSchema),
  });
  const plan = useStorePlan();
  const [selected, setSelected] = useState<string>();

  if (overview.isError) {
    return <LoadFailed error={overview.error} onRetry={() => void overview.refetch()} />;
  }
  if (overview.isPending) return <Loading label="Loading your store" className="h-96" />;

  const { store, productCount, shelfCount, unitsOnHand, lowStock } = overview.data;
  return (
    <>
      <h1 className="text-3xl font-extrabold">{store.name}</h1>
      <p className="mt-1 text-steel">
        {number.format(unitsOnHand)} units of {number.format(productCount)} products on{' '}
        {number.format(shelfCount)} shelves.
      </p>
      <div className="mt-6 grid items-start gap-8 lg:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)]">
        <section aria-label="Floor plan">
          {plan.isError ? (
            <LoadFailed error={plan.error} onRetry={() => void plan.refetch()} />
          ) : plan.isPending ? (
            <Loading label="Loading the floor plan" className="aspect-[28/16]" />
          ) : (
            <StorePlan
              plan={plan.data}
              flagged={new Set(lowStock.map((item) => item.shelfCode))}
              selected={selected}
              description="Floor plan of the store. Shelves with low stock are listed next to it."
            />
          )}
        </section>
        <LowStock items={lowStock} selected={selected} onSelect={setSelected} />
      </div>
    </>
  );
}

function LowStock({
  items,
  selected,
  onSelect,
}: {
  items: Overview['lowStock'];
  selected: string | undefined;
  onSelect: (code: string | undefined) => void;
}) {
  return (
    <section aria-labelledby="low-stock">
      <h2 id="low-stock" className="text-xl font-bold">
        Running low
      </h2>
      {items.length === 0 ? (
        <p className="mt-1 text-steel">Every product is above its alert level.</p>
      ) : (
        <>
          <p className="mt-1 flex items-center gap-2 text-steel">
            <span aria-hidden className="size-3.5 bg-tape" />
            {items.length} to restock. Choose a shelf to find it on the plan.
          </p>
          <ul className="mt-4 divide-y divide-line border-y border-line">
            {items.map((item) => {
              const isSelected = item.shelfCode === selected;
              return (
                <li key={item.productId} className="flex items-center gap-4 py-2">
                  <button
                    type="button"
                    aria-pressed={isSelected}
                    aria-label={`Show shelf ${item.shelfCode} on the plan`}
                    className="-my-1 min-h-11 cursor-pointer"
                    onClick={() => onSelect(isSelected ? undefined : item.shelfCode)}
                  >
                    <ShelfTag code={item.shelfCode} active={isSelected} />
                  </button>
                  <span className="min-w-0 flex-1 leading-snug">
                    {item.name} <span className="whitespace-nowrap text-steel">{item.unit}</span>
                  </span>
                  <span className="text-right leading-snug">
                    <strong>{number.format(item.available)}</strong> left
                    <span className="block text-sm text-steel">alert at {item.threshold}</span>
                  </span>
                </li>
              );
            })}
          </ul>
        </>
      )}
    </section>
  );
}
