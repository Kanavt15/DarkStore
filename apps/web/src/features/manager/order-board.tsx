import {
  BOARD_STATUSES,
  type BoardOrder,
  type BoardStatus,
  type ManagerOverview,
} from '@darkstore/contracts';
import Link from 'next/link';
import { useState } from 'react';
import { Button } from '@/components/button';
import { timeLeft } from '@/lib/due';
import { shortId } from '@/lib/short-id';
import { BOARD_TEXT } from './board-status';

const LANE_LENGTH = 6;

export function OrderBoard({
  orders,
  counts,
  now,
}: {
  orders: BoardOrder[];
  counts: ManagerOverview['orderCounts'];
  now: number;
}) {
  return (
    <section aria-labelledby="board" className="mt-10">
      <h2 id="board" className="text-xl font-bold">
        Open orders
      </h2>
      <div className="mt-4 grid grid-cols-[minmax(0,1fr)] items-start gap-6 sm:grid-cols-2 xl:grid-cols-4">
        {BOARD_STATUSES.map((status) => (
          <Lane
            key={status}
            status={status}
            orders={orders.filter((order) => order.status === status)}
            total={counts[status]}
            now={now}
          />
        ))}
      </div>
    </section>
  );
}

/** One stage of the board, with the orders due first at the top. */
function Lane({
  status,
  orders,
  total,
  now,
}: {
  status: BoardStatus;
  orders: BoardOrder[];
  total: number;
  now: number;
}) {
  const [isOpen, setIsOpen] = useState(false);
  const shown = isOpen ? orders : orders.slice(0, LANE_LENGTH);
  return (
    <section aria-labelledby={`lane-${status}`} className="border-t-8 border-petrol">
      <h3 id={`lane-${status}`} className="flex justify-between gap-4 py-2 font-bold">
        {BOARD_TEXT[status]}
        <span>{total}</span>
      </h3>
      {total === 0 && <p className="border-t border-line py-3 text-steel">None right now.</p>}
      <ul className="space-y-2">
        {shown.map((order) => (
          <li key={order.id}>
            <Card order={order} now={now} />
          </li>
        ))}
      </ul>
      {orders.length > LANE_LENGTH && (
        <Button look="quiet" className="mt-2 w-full" onClick={() => setIsOpen(!isOpen)}>
          {isOpen ? `Show the first ${LANE_LENGTH}` : `Show all ${orders.length}`}
        </Button>
      )}
      {isOpen && total > orders.length && (
        <p className="mt-2 text-sm text-steel">
          Another {total - orders.length} are due later and not listed.
        </p>
      )}
    </section>
  );
}

function Card({ order, now }: { order: BoardOrder; now: number }) {
  const due = timeLeft(order.promisedAt, now);
  const { unitCount, checkedCount, lineCount, pickerName, isSimulated } = order;
  return (
    <Link
      href={`/manage/orders/${order.id}`}
      className={`block border-l-4 bg-panel px-4 pt-3 pb-2 leading-snug hover:underline ${
        due.isLate ? 'border-fault' : 'border-transparent'
      }`}
    >
      <span className="flex items-baseline justify-between gap-4">
        <span className={`text-lg font-bold ${due.isLate ? 'text-fault' : ''}`}>{due.text}</span>
        {isSimulated && <span className="text-sm text-steel">Simulated</span>}
      </span>
      <span className="block text-steel">
        {unitCount} {unitCount === 1 ? 'item' : 'items'}, order {shortId(order.id)}
      </span>
      {order.status === 'PAID' && checkedCount > 0 && (
        <span className="block text-steel">
          Handed back, {checkedCount} of {lineCount} checked
        </span>
      )}
      {pickerName && (
        <span className="block text-steel">
          {pickerName}
          {order.status === 'PICKING' && `, ${checkedCount} of ${lineCount} checked`}
        </span>
      )}
    </Link>
  );
}
