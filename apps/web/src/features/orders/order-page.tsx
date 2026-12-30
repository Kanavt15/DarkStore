'use client';

import { customerCanCancel, type OrderDetail, type OrderStatus } from '@darkstore/contracts';
import Link from 'next/link';
import { Button } from '@/components/button';
import { LoadFailed, Loading, Notice } from '@/components/states';
import { PayPanel } from '@/features/payment/pay-panel';
import { Totals } from '@/features/shop/totals';
import { ApiError } from '@/lib/api';
import { formatTime, timeLeft } from '@/lib/due';
import { formatPaise } from '@/lib/money';
import { shortId } from '@/lib/short-id';
import { useNow } from '@/lib/use-now';
import { isOnItsWay, STATUS_TEXT } from './status';
import { useCancelOrder, useOrder } from './use-orders';

export function OrderPage({ orderId }: { orderId: string }) {
  const { data: order, error, refetch } = useOrder(orderId);

  if (error instanceof ApiError && error.status === 404) {
    return (
      <Notice title="There is no such order on your account">
        <Link
          href="/shop/orders"
          className="font-semibold text-petrol underline underline-offset-4"
        >
          See your orders
        </Link>
      </Notice>
    );
  }
  if (!order) {
    return error ? (
      <LoadFailed error={error} onRetry={() => void refetch()} />
    ) : (
      <Loading label="Loading your order" className="h-96" />
    );
  }

  return (
    <>
      <p className="text-steel">Order {shortId(order.id)}</p>
      <h1 className="text-3xl font-extrabold" aria-live="polite">
        {STATUS_TEXT[order.status]}
      </h1>
      <div className="mb-6">
        {order.promisedAt && isOnItsWay(order.status) && <DueTime promisedAt={order.promisedAt} />}
      </div>
      <div className="grid grid-cols-[minmax(0,1fr)] items-start gap-10 lg:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]">
        <div className="space-y-8">
          {order.status === 'PENDING_PAYMENT' ? (
            <PayPanel order={order} />
          ) : (
            <Outcome order={order} />
          )}
          <Progress order={order} />
        </div>
        <Receipt order={order} title="What you ordered" />
      </div>
    </>
  );
}

function DueTime({ promisedAt }: { promisedAt: string }) {
  const { isLate } = timeLeft(promisedAt, useNow());
  const time = formatTime(promisedAt);
  return (
    <p className="mt-1 text-lg">
      {isLate ? `Running late. It was due by ${time}.` : `Due by ${time}`}
    </p>
  );
}

function Outcome({ order }: { order: OrderDetail }) {
  const cancel = useCancelOrder(order.id);
  const { refundedPaise, refundPendingPaise } = order.payment;
  return (
    <div className="space-y-3">
      {order.status === 'EXPIRED' && refundPendingPaise === 0 && (
        <p>
          The payment did not arrive in time, so the items went back on the shelf. You have not been
          charged.
        </p>
      )}
      {refundPendingPaise > 0 && (
        <p>{formatPaise(refundPendingPaise)} is on its way back to you.</p>
      )}
      {refundedPaise > 0 && <p>{formatPaise(refundedPaise)} was refunded.</p>}
      {customerCanCancel(order.status) && (
        <>
          <Button look="quiet" disabled={cancel.isPending} onClick={() => cancel.mutate()}>
            {cancel.isPending ? 'Cancelling' : 'Cancel order'}
          </Button>
          {cancel.isError && (
            <p role="alert" className="text-fault">
              {cancel.error.message}.
            </p>
          )}
        </>
      )}
    </div>
  );
}

const NORMAL_PATH: OrderStatus[] = [
  'PENDING_PAYMENT',
  'PAID',
  'PICKING',
  'PACKED',
  'OUT_FOR_DELIVERY',
  'DELIVERED',
];

/** What has happened so far, then what is still to come if the order is on its normal way. */
export function Progress({ order }: { order: OrderDetail }) {
  const position = NORMAL_PATH.indexOf(order.status);
  const ahead = position === -1 ? [] : NORMAL_PATH.slice(position + 1);
  return (
    <section aria-labelledby="progress">
      <h2 id="progress" className="text-xl font-bold">
        Progress
      </h2>
      <ol className="mt-3 border-l-4 border-petrol">
        {order.events.map((event, index) => (
          <li key={event.version} className="flex items-baseline gap-4 py-1.5 pl-4">
            <span className="w-20 text-sm text-steel">{formatTime(event.at)}</span>
            <span className="font-semibold">
              {event.status === 'PAID' && order.events[index - 1]?.status === 'PICKING'
                ? 'Waiting for another picker'
                : STATUS_TEXT[event.status]}
            </span>
          </li>
        ))}
      </ol>
      {ahead.length > 0 && (
        <ol aria-label="Still to come" className="border-l-4 border-line">
          {ahead.map((status) => (
            <li key={status} className="py-1.5 pl-28 text-steel">
              {STATUS_TEXT[status]}
            </li>
          ))}
        </ol>
      )}
      <p className="mt-3 text-sm text-steel">Riders are simulated in this demo.</p>
    </section>
  );
}

export function Receipt({ order, title }: { order: OrderDetail; title: string }) {
  const { name, line1, pincode, phone } = order.deliveryAddress;
  return (
    <section aria-labelledby="receipt" className="bg-panel p-5">
      <h2 id="receipt" className="text-xl font-bold">
        {title}
      </h2>
      <ul className="my-3 divide-y divide-line border-y border-line">
        {order.items.map((item) => (
          <li key={item.productId} className="flex justify-between gap-4 py-2">
            <span>
              {item.qty} × {item.name}{' '}
              <span className="whitespace-nowrap text-steel">{item.unit}</span>
              {item.missingQty > 0 && (
                <span className="block text-sm text-fault">
                  {item.missingQty === item.qty ? 'Not' : `${item.missingQty} not`} on the shelf
                </span>
              )}
            </span>
            <span>{formatPaise(item.unitPricePaise * item.qty)}</span>
          </li>
        ))}
      </ul>
      <Totals {...order} />
      <h3 className="mt-5 font-bold">Deliver to</h3>
      <address className="text-steel not-italic">
        {name}
        <br />
        {line1}, {pincode}
        <br />
        {phone}
      </address>
    </section>
  );
}
