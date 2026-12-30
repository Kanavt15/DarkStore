'use client';

import type { RestockItem, RestockPlan } from '@darkstore/contracts';
import { useEffect, useRef } from 'react';
import { Button } from '@/components/button';
import { ShelfTag } from '@/components/shelf-tag';
import { LoadFailed, Loading } from '@/components/states';
import { formatMoment } from '@/lib/due';
import { count, formatNumber } from '@/lib/number';
import { useNow } from '@/lib/use-now';
import { HourlyChart } from './hourly-chart';
import { useReceiveDelivery, useRestockPlan } from './use-store';

export function RestockPage() {
  const plan = useRestockPlan();
  if (!plan.data) {
    return plan.isError ? (
      <LoadFailed error={plan.error} onRetry={() => void plan.refetch()} />
    ) : (
      <Loading label="Working out what to restock" className="h-96" />
    );
  }
  const { forecast, items } = plan.data;
  return (
    <>
      <h1 className="text-3xl font-extrabold">Restock</h1>
      <Forecast forecast={forecast} />
      <Suggestions items={items} />
    </>
  );
}

function Forecast({ forecast }: { forecast: RestockPlan['forecast'] }) {
  const { source, from, hourlyUnits, includesDemoHistory } = forecast;
  const total = Math.round(hourlyUnits.reduce((sum, units) => sum + units, 0));
  if (total === 0) {
    return (
      <p className="mt-1 max-w-prose text-steel">
        Too little has sold so far to forecast from. Products at their alert level are listed
        anyway.
      </p>
    );
  }
  return (
    <section aria-labelledby="forecast">
      <p className="mt-1 text-steel">
        About {count(total, 'unit')} should sell in the next {hourlyUnits.length} hours.
      </p>
      <h2 id="forecast" className="mt-6 text-xl font-bold">
        Units expected each hour
      </h2>
      <div className="mt-3">
        <HourlyChart from={from} units={hourlyUnits} />
      </div>
      <p className="mt-1 max-w-prose text-sm text-steel">
        {source === 'STOCKSENSE'
          ? 'Forecast by StockSense.'
          : 'Each hour is the average of the same hour on the days before.'}
        {includesDemoHistory && ' Some of those sales are made up, so that a new store has a past.'}
      </p>
    </section>
  );
}

const toDelivery = ({ productId, suggestedUnits }: RestockItem) => ({
  productId,
  qty: suggestedUnits,
});

function Suggestions({ items }: { items: RestockItem[] }) {
  const receive = useReceiveDelivery();
  const heading = useRef<HTMLHeadingElement>(null);
  const table = useRef<HTMLTableElement>(null);
  /** The row whose button was pressed. It goes away, and its neighbour then takes the focus. */
  const pressed = useRef<number>(undefined);

  const { isSuccess } = receive;
  useEffect(() => {
    if (!isSuccess || pressed.current === undefined) return;
    const buttons = table.current?.querySelectorAll('button') ?? [];
    const next = buttons[Math.min(pressed.current, buttons.length - 1)] ?? heading.current;
    next?.focus({ preventScroll: true });
    pressed.current = undefined;
  }, [isSuccess]);

  const total = items.reduce((sum, item) => sum + item.suggestedUnits, 0);
  const add = (chosen: RestockItem[], row: number) => {
    if (receive.isPending) return;
    pressed.current = row;
    receive.mutate(chosen.map(toDelivery));
  };
  const added = receive.isSuccess ? receive.variables : [];

  return (
    <section aria-labelledby="suggestions" className="mt-10">
      <h2 id="suggestions" ref={heading} tabIndex={-1} className="text-xl font-bold">
        What to bring in
      </h2>
      <div className="mt-1 flex flex-wrap items-center justify-between gap-x-8 gap-y-3">
        <p className="max-w-prose text-steel">
          {items.length === 0
            ? 'The shelves hold enough for the next 24 hours.'
            : `${count(items.length, 'product')} will not last 24 hours above the alert level. ` +
              'Deliveries are simulated: the units are on the shelf at once.'}
        </p>
        {items.length > 1 && (
          <Button aria-disabled={receive.isPending} onClick={() => add(items, 0)}>
            Add all {formatNumber(total)} units
          </Button>
        )}
      </div>
      <p role="status" className={added.length > 0 ? 'mt-3 font-semibold' : 'sr-only'}>
        {added.length > 0 &&
          `Added ${count(
            added.reduce((sum, { qty }) => sum + qty, 0),
            'unit',
          )} of ${count(added.length, 'product')}.`}
      </p>
      {receive.isError && (
        <div role="alert" className="mt-3 border-l-4 border-fault bg-panel p-4">
          <p className="mb-3">The delivery was not added. {receive.error.message}.</p>
          {/* Takes the focus, because the row that was pressed may be out of sight, or gone. */}
          <Button autoFocus look="quiet" onClick={() => receive.mutate(receive.variables)}>
            Try again
          </Button>
        </div>
      )}
      {items.length > 0 && (
        <table ref={table} className="mt-4 w-full border-y border-line">
          <thead>
            <tr className="border-b-8 border-petrol text-left align-bottom">
              <th scope="col" className="w-20 py-2 pr-4">
                Shelf
              </th>
              <th scope="col" className="py-2">
                Product
              </th>
              <th scope="col" className={`${AMOUNT} max-md:hidden`}>
                Can be sold
              </th>
              <th scope="col" className={`${AMOUNT} max-md:hidden`}>
                Should sell
              </th>
              <th scope="col" className="py-2 pl-8 max-md:hidden">
                Runs out
              </th>
              <th scope="col" className={AMOUNT}>
                Suggested
              </th>
            </tr>
          </thead>
          <tbody className="divide-y divide-line">
            {items.map((item, row) => (
              <Row
                key={item.productId}
                item={item}
                isBusy={receive.isPending}
                onAdd={() => add([item], row)}
              />
            ))}
          </tbody>
        </table>
      )}
    </section>
  );
}

/** A forecast is not good to the minute. */
const roundToTenMinutes = (iso: string) =>
  new Date(Math.round(Date.parse(iso) / 600_000) * 600_000).toISOString();

const AMOUNT = 'py-2 pl-4 text-right';

function Row({ item, isBusy, onAdd }: { item: RestockItem; isBusy: boolean; onAdd: () => void }) {
  const now = useNow();
  const { name, unit, shelfCode, suggestedUnits, isLow, emptyAt } = item;
  const available = item.onHand - item.reserved;
  const expected = Math.round(item.expectedUnits);
  const runsOut =
    available <= 0
      ? 'Empty now'
      : emptyAt === null
        ? 'Lasts'
        : `Around ${formatMoment(roundToTenMinutes(emptyAt), now)}`;
  return (
    <tr>
      <td className="py-2 pr-4">
        <ShelfTag code={shelfCode} />
      </td>
      <th scope="row" className="py-2 text-left leading-snug font-normal">
        {name} <span className="whitespace-nowrap text-steel">{unit}</span>
        <span className="block text-sm text-steel md:hidden">
          {formatNumber(available)} left, {formatNumber(expected)} should sell.{' '}
          {emptyAt !== null && `${runsOut}.`}
        </span>
      </th>
      <td className={`${AMOUNT} max-md:hidden`}>
        <span
          className={`-mr-2 inline-block min-w-12 px-2 pt-1 font-bold ${isLow ? 'bg-tape' : ''}`}
        >
          {formatNumber(available)}
        </span>
        {isLow && <span className="sr-only"> running low</span>}
      </td>
      <td className={`${AMOUNT} max-md:hidden`}>{formatNumber(expected)}</td>
      <td className={`py-2 pl-8 max-md:hidden ${available <= 0 ? 'font-bold' : ''}`}>{runsOut}</td>
      <td className={AMOUNT}>
        <Button
          look="quiet"
          aria-disabled={isBusy}
          aria-label={`Add ${suggestedUnits} units of ${name} ${unit}`}
          className="whitespace-nowrap"
          onClick={onAdd}
        >
          Add {formatNumber(suggestedUnits)}
        </Button>
      </td>
    </tr>
  );
}
