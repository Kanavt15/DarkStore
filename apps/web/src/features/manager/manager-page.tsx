'use client';

import type { ActiveTrip, BoardOrder, ManagerOverview } from '@darkstore/contracts';
import Link from 'next/link';
import { useMemo, useState } from 'react';
import { ShelfTag } from '@/components/shelf-tag';
import { LoadFailed, Loading } from '@/components/states';
import { useIsLive } from '@/features/realtime/realtime-provider';
import { StoreMap } from '@/features/store-plan/store-map';
import { useStorePlan } from '@/features/store-plan/use-store-plan';
import { timeLeft } from '@/lib/due';
import { count, formatNumber } from '@/lib/number';
import { shortId } from '@/lib/short-id';
import { useNow } from '@/lib/use-now';
import { BOARD_TEXT } from './board-status';
import { OrderBoard } from './order-board';
import { RushHour } from './rush-hour';
import { useOverview } from './use-store';

export function ManagerPage() {
  const overview = useOverview();
  const isLive = useIsLive();
  const now = useNow();
  const [selected, setSelected] = useState<string>();

  if (!overview.data) {
    return overview.isError ? (
      <LoadFailed error={overview.error} onRetry={() => void overview.refetch()} />
    ) : (
      <Loading label="Loading your store" className="h-96" />
    );
  }
  const { store, orders, orderCounts, trips, lowStock, recountCount, walking, rushHour } =
    overview.data;
  const total = Object.values(orderCounts).reduce((sum, orders) => sum + orders, 0);
  const late = orders.filter((order) => timeLeft(order.promisedAt, now).isLate);

  return (
    <>
      <h1 className="text-3xl font-extrabold">{store.name}</h1>
      <p className="mt-1 text-steel">
        {total === 0 ? 'No open orders' : count(total, 'open order')}
        {total > 0 && (late.length === 0 ? ', none late' : `, ${late.length} late`)}.{' '}
        {trips.length === 0 ? 'Nobody is picking' : `${count(trips.length, 'picker')} on the floor`}
        .
      </p>
      <RushHour rushHour={rushHour} now={now} />
      {!isLive && (
        <p role="status" className="mt-4 border-l-4 border-tape bg-panel p-4">
          Live updates are off. This page checks for changes every few seconds.
        </p>
      )}
      <div className="mt-6 grid grid-cols-[minmax(0,1fr)] items-start gap-8 lg:grid-cols-[minmax(0,1.7fr)_minmax(0,1fr)]">
        <Floor trips={trips} lowStock={lowStock} selected={selected} />
        <div className="space-y-8">
          {late.length > 0 && <LateOrders orders={late} now={now} />}
          <LowStock items={lowStock} selected={selected} onSelect={setSelected} />
          {recountCount > 0 && <ToCount total={recountCount} />}
        </div>
      </div>
      <OrderBoard orders={orders} counts={orderCounts} now={now} />
      <Walking walking={walking} />
    </>
  );
}

function Floor({
  trips,
  lowStock,
  selected,
}: {
  trips: ActiveTrip[];
  lowStock: ManagerOverview['lowStock'];
  selected: string | undefined;
}) {
  const plan = useStorePlan();
  const flagged = useMemo(() => new Set(lowStock.map((item) => item.shelfCode)), [lowStock]);
  const walkers = useMemo(
    () => trips.map(({ id, pickerName, walk }) => ({ id, name: pickerName.split(' ')[0]!, walk })),
    [trips],
  );
  return (
    <section aria-label="Store map">
      {plan.isError ? (
        <LoadFailed error={plan.error} onRetry={() => void plan.refetch()} />
      ) : plan.isPending ? (
        <Loading label="Loading the store map" className="aspect-[4/3] sm:aspect-[28/16]" />
      ) : (
        <StoreMap
          plan={plan.data}
          flagged={flagged}
          selected={selected}
          walkers={walkers}
          description="Map of the store. Pickers and shelves with low stock are listed next to it."
        />
      )}
      {trips.length > 0 && (
        <ul aria-label="Pickers" className="mt-4 divide-y divide-line border-y border-line">
          {trips.map((trip) => (
            <li key={trip.id} className="flex flex-wrap items-baseline gap-x-6 py-2.5">
              <span className="font-bold">{trip.pickerName}</span>
              <span className="text-steel">
                {trip.checkedCount} of {trip.lineCount} checked
                {trip.orderIds.length > 1 && `, ${trip.orderIds.length} orders`}
              </span>
              <span className="sm:ml-auto">
                {trip.nextShelf ? (
                  <>
                    Next shelf <strong>{trip.nextShelf}</strong>
                  </>
                ) : (
                  'Packing'
                )}
              </span>
            </li>
          ))}
        </ul>
      )}
      <p className="mt-2 text-sm text-steel">
        Picker positions are simulated from the items they have checked. Nobody is tracked.
      </p>
    </section>
  );
}

function LateOrders({ orders, now }: { orders: BoardOrder[]; now: number }) {
  return (
    <section aria-labelledby="late">
      <h2 id="late" className="text-xl font-bold">
        Late orders
      </h2>
      <ul className="mt-3 divide-y divide-line border-l-4 border-fault bg-panel px-4">
        {orders.slice(0, SHORT_LIST).map((order) => (
          <li key={order.id}>
            <Link
              href={`/manage/orders/${order.id}`}
              className="flex min-h-14 items-center justify-between gap-4 py-2 leading-snug hover:underline"
            >
              <span>
                <span className="font-semibold">Order {shortId(order.id)}</span>
                <span className="block text-sm text-steel">{BOARD_TEXT[order.status]}</span>
              </span>
              <span className="font-bold text-fault">{timeLeft(order.promisedAt, now).text}</span>
            </Link>
          </li>
        ))}
      </ul>
      {orders.length > SHORT_LIST && (
        <p className="mt-2 text-steel">
          And {orders.length - SHORT_LIST} more, first in each column below.
        </p>
      )}
    </section>
  );
}

const SHORT_LIST = 6;

function LowStock({
  items,
  selected,
  onSelect,
}: {
  items: ManagerOverview['lowStock'];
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
            <span aria-hidden className="size-3.5 shrink-0 bg-tape" />
            {count(items.length, 'product')} to restock. Choose a shelf to find it on the map.
          </p>
          <ul className="mt-4 divide-y divide-line border-y border-line">
            {items.slice(0, SHORT_LIST).map((item) => {
              const isSelected = item.shelfCode === selected;
              return (
                <li key={item.productId} className="flex items-center gap-4 py-2">
                  <button
                    type="button"
                    aria-pressed={isSelected}
                    aria-label={`Show shelf ${item.shelfCode} on the map`}
                    className="-my-1 min-h-11 cursor-pointer"
                    onClick={() => onSelect(isSelected ? undefined : item.shelfCode)}
                  >
                    <ShelfTag code={item.shelfCode} active={isSelected} />
                  </button>
                  <span className="min-w-0 flex-1 leading-snug">
                    {item.name} <span className="whitespace-nowrap text-steel">{item.unit}</span>
                  </span>
                  <span className="text-right leading-snug">
                    <strong>{formatNumber(item.onHand - item.reserved)}</strong> left
                    <span className="block text-sm text-steel">alert at {item.threshold}</span>
                  </span>
                </li>
              );
            })}
          </ul>
          <Link
            href="/manage/stock?show=low"
            className="mt-2 flex min-h-11 items-center font-semibold text-petrol underline underline-offset-4"
          >
            See {items.length > SHORT_LIST ? `all ${items.length}` : 'them'} in stock
          </Link>
        </>
      )}
    </section>
  );
}

/** The books are wrong somewhere, and only somebody who looks can say by how much. */
function ToCount({ total }: { total: number }) {
  return (
    <section aria-labelledby="to-count">
      <h2 id="to-count" className="text-xl font-bold">
        To count
      </h2>
      <p className="mt-1 text-steel">
        Pickers did not find all there should be of {count(total, 'product')}.
      </p>
      <Link
        href="/manage/stock?show=count"
        className="mt-2 flex min-h-11 items-center font-semibold text-petrol underline underline-offset-4"
      >
        Count {total === 1 ? 'it' : 'them'}
      </Link>
    </section>
  );
}

function Walking({ walking }: { walking: ManagerOverview['walking'] }) {
  const { tripCount, distance, cartOrderDistance, unbatchedDistance } = walking;
  if (tripCount === 0) return null;
  const rows = [
    { name: 'Optimized routes', metres: distance },
    { name: 'One optimized trip per order', metres: unbatchedDistance },
    { name: 'Same trips in cart order', metres: cartOrderDistance },
  ];
  const longest = Math.max(1, ...rows.map((row) => row.metres));
  return (
    <section aria-labelledby="walking" className="mt-10 max-w-3xl">
      <h2 id="walking" className="text-xl font-bold">
        Walking
      </h2>
      <p className="mt-1 text-steel">
        Planned distance of {count(tripCount, 'trip')} finished in the last 24 hours, and what the
        alternatives would have been.
      </p>
      <dl className="mt-4 space-y-3">
        {rows.map(({ name, metres }, index) => (
          <div key={name} className="sm:flex sm:items-center">
            <dt className="shrink-0 sm:w-56">{name}</dt>
            <dd className="flex flex-1 items-center font-bold">
              <span aria-hidden className="flex-1">
                <span
                  className={`block h-5 ${index === 0 ? 'bg-petrol' : 'bg-rack'}`}
                  style={{ width: `${(metres / longest) * 100}%` }}
                />
              </span>
              <span className="w-20 pt-1 text-right">{formatNumber(metres)} m</span>
            </dd>
          </div>
        ))}
      </dl>
    </section>
  );
}
