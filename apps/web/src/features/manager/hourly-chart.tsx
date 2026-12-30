import { useState } from 'react';
import { formatTime } from '@/lib/due';
import { formatNumber } from '@/lib/number';

const HOUR_MS = 60 * 60 * 1000;
const HOURS_PER_MARK = 6;

/** Less than ten units are worth a decimal, more are not. */
const roughly = (units: number) =>
  formatNumber(units < 10 ? Math.round(units * 10) / 10 : Math.round(units));

/**
 * Units for each hour as bars. The label sits on the busiest hour until another is pointed
 * at. The chart is hidden from screen readers, because the table below it says the same.
 */
export function HourlyChart({ from, units }: { from: string; units: number[] }) {
  const [pointed, setPointed] = useState<number>();
  const hours = units.map((value, index) => ({
    start: new Date(Date.parse(from) + index * HOUR_MS).toISOString(),
    value,
  }));
  const most = Math.max(...units);
  const labelled = pointed ?? units.indexOf(most);
  const across = (index: number) => `${(index / hours.length) * 100}%`;
  const labelAt = across(labelled + 0.5);

  return (
    <div className="max-w-3xl">
      <div aria-hidden className="relative pt-9" onPointerLeave={() => setPointed(undefined)}>
        <p
          className="absolute top-0 rounded bg-petrol-deep px-2 pt-1.5 pb-0.5 text-sm whitespace-nowrap text-panel"
          // Shifted by as much of its own width as it is along the chart, so it never sticks out.
          style={{ left: labelAt, transform: `translateX(-${labelAt})` }}
        >
          {formatTime(hours[labelled]!.start)}: <strong>{roughly(hours[labelled]!.value)}</strong>
        </p>
        <div className="flex h-36 border-b border-steel">
          {hours.map(({ start, value }, index) => (
            // The whole column reacts, so short bars are as easy to point at as tall ones.
            <div
              key={start}
              className="flex flex-1 items-end px-px"
              onPointerEnter={() => setPointed(index)}
            >
              <div
                className={`w-full rounded-t ${index === labelled ? 'bg-petrol-deep' : 'bg-petrol/75'}`}
                style={{ height: `${(value / most) * 100}%` }}
              />
            </div>
          ))}
        </div>
        <div className="relative h-7 text-sm text-steel">
          {hours.map(
            ({ start }, index) =>
              index % HOURS_PER_MARK === 0 && (
                <span key={start} className="absolute top-1.5" style={{ left: across(index) }}>
                  {formatTime(start)}
                </span>
              ),
          )}
        </div>
      </div>
      <details className="mt-1">
        <summary className="flex min-h-11 w-fit cursor-pointer items-center font-semibold text-petrol underline underline-offset-4">
          These hours as a table
        </summary>
        <table className="w-full max-w-xs">
          <thead>
            <tr className="border-b border-steel text-left">
              <th scope="col" className="py-1">
                Hour from
              </th>
              <th scope="col" className="py-1 text-right">
                Units
              </th>
            </tr>
          </thead>
          <tbody className="divide-y divide-line">
            {hours.map(({ start, value }) => (
              <tr key={start}>
                <th scope="row" className="py-1 text-left font-normal">
                  {formatTime(start)}
                </th>
                <td className="py-1 text-right">{roughly(value)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </details>
    </div>
  );
}
