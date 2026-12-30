'use client';

import type { StockLevel } from '@darkstore/contracts';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { useState } from 'react';
import { ShelfTag } from '@/components/shelf-tag';
import { LoadFailed, Loading } from '@/components/states';
import { formatNumber } from '@/lib/number';
import { CountList } from './count-list';
import { useStock } from './use-store';

function matches({ name, unit, shelfCode }: StockLevel, search: string): boolean {
  const text = `${name} ${unit} ${shelfCode}`.toLowerCase();
  return search
    .toLowerCase()
    .split(/\s+/)
    .every((word) => text.includes(word));
}

export function StockPage() {
  const stock = useStock();
  const show = useSearchParams().get('show');
  const [search, setSearch] = useState('');

  if (!stock.data) {
    return stock.isError ? (
      <LoadFailed error={stock.error} onRetry={() => void stock.refetch()} />
    ) : (
      <Loading label="Loading stock levels" className="h-96" />
    );
  }
  const { products } = stock.data;
  const units = products.reduce((total, item) => total + item.onHand, 0);
  const low = products.filter((item) => item.isLow);
  const toCount = products.filter((item) => item.recountSince !== null);
  const chosen = show === 'low' ? low : show === 'count' ? toCount : products;
  const shown = chosen.filter((item) => matches(item, search.trim()));

  return (
    <>
      <h1 className="text-3xl font-extrabold">Stock</h1>
      <p className="mt-1 text-steel">
        {formatNumber(units)} units of {formatNumber(products.length)} products on the shelves.
      </p>
      <div className="mt-6 flex flex-wrap items-end gap-x-8 gap-y-3">
        <div className="w-full max-w-sm">
          <label htmlFor="stock-search" className="font-semibold">
            Find a product or shelf
          </label>
          <input
            id="stock-search"
            type="search"
            maxLength={60}
            placeholder="Milk, C-04"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            className="mt-1 block min-h-12 w-full rounded border border-steel bg-panel px-3 pt-1 placeholder:text-steel"
          />
        </div>
        <nav aria-label="Which products" className="flex flex-wrap gap-x-6">
          {[
            {
              href: '/manage/stock',
              label: `All ${products.length}`,
              isCurrent: chosen === products,
            },
            {
              href: '/manage/stock?show=low',
              label: `Running low ${low.length}`,
              isCurrent: chosen === low,
            },
            {
              href: '/manage/stock?show=count',
              label: `To count ${toCount.length}`,
              isCurrent: chosen === toCount,
            },
          ].map(({ href, label, isCurrent }) => (
            <Link
              key={href}
              href={href}
              replace
              scroll={false}
              aria-current={isCurrent ? 'page' : undefined}
              className="flex min-h-12 items-center pt-1 hover:underline aria-[current=page]:font-bold aria-[current=page]:underline aria-[current=page]:decoration-4 aria-[current=page]:underline-offset-8"
            >
              {label}
            </Link>
          ))}
        </nav>
      </div>

      <p role="status" className="sr-only">
        {shown.length} products shown
      </p>
      {chosen === toCount ? (
        <CountList items={shown} search={search.trim()} />
      ) : shown.length === 0 ? (
        <p className="mt-6 border-t border-line pt-6 text-lg">
          {search.trim() ? (
            <>Nothing matches “{search.trim()}”. Try part of a name, or a shelf like C-04.</>
          ) : (
            'Every product is above its alert level.'
          )}
        </p>
      ) : (
        <StockTable items={shown} />
      )}
    </>
  );
}

function StockTable({ items }: { items: StockLevel[] }) {
  const amount = 'py-2 pl-4 text-right';
  return (
    <table className="mt-6 w-full border-y border-line">
      <thead>
        <tr className="border-b-8 border-petrol text-left align-bottom">
          <th scope="col" className="w-20 py-2 pr-4">
            Shelf
          </th>
          <th scope="col" className="py-2">
            Product
          </th>
          <th scope="col" className={`${amount} max-md:hidden`}>
            On the shelf
          </th>
          <th scope="col" className={`${amount} max-md:hidden`}>
            Held for orders
          </th>
          <th scope="col" className={amount}>
            Can be sold
          </th>
          <th scope="col" className={`${amount} max-md:hidden`}>
            Alert at
          </th>
        </tr>
      </thead>
      <tbody className="divide-y divide-line">
        {items.map((item) => (
          <tr key={item.productId} className="align-baseline">
            <td className="py-2 pr-4">
              <ShelfTag code={item.shelfCode} />
            </td>
            <th scope="row" className="py-2 text-left leading-snug font-normal">
              {item.name} <span className="whitespace-nowrap text-steel">{item.unit}</span>
              <span className="block text-sm text-steel md:hidden">
                {formatNumber(item.onHand)} on the shelf, {formatNumber(item.reserved)} held, alert
                at {item.threshold}
              </span>
            </th>
            <td className={`${amount} max-md:hidden`}>{formatNumber(item.onHand)}</td>
            <td className={`${amount} max-md:hidden`}>{formatNumber(item.reserved)}</td>
            <td className={amount}>
              <span
                className={`-mr-2 inline-block min-w-12 px-2 pt-1 font-bold ${item.isLow ? 'bg-tape' : ''}`}
              >
                {formatNumber(item.onHand - item.reserved)}
              </span>
              {item.isLow && <span className="sr-only"> running low</span>}
            </td>
            <td className={`${amount} max-md:hidden`}>{formatNumber(item.threshold)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
