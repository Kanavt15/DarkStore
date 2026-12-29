'use client';

import {
  BOARD_STATUSES,
  managerCanCancel,
  type BoardStatus,
  type OrderDetail as Order,
  type OrderStatus,
} from '@darkstore/contracts';
import Link from 'next/link';
import { useState } from 'react';
import { Button } from '@/components/button';
import { LoadFailed, Loading, Notice } from '@/components/states';
import { Progress, Receipt } from '@/features/orders/order-page';
import { STATUS_TEXT } from '@/features/orders/status';
import { useCancelOrder, useOrder } from '@/features/orders/use-orders';
import { ApiError } from '@/lib/api';
import { formatTime, timeLeft } from '@/lib/due';
import { formatPaise } from '@/lib/money';
import { shortId } from '@/lib/short-id';
import { useNow } from '@/lib/use-now';
import { BOARD_TEXT } from './board-status';

const isOnBoard = (status: OrderStatus): status is BoardStatus =>
  (BOARD_STATUSES as readonly OrderStatus[]).includes(status);

const backLink = (
  <Link
    href="/manage"
    className="inline-flex min-h-11 items-center font-semibold text-petrol underline underline-offset-4"
  >
    Back to the store
  </Link>
);

/** One order as the manager sees it: where it is, what is on it, and a way to call it off. */
export function OrderDetail({ orderId }: { orderId: string }) {
  const { data: order, error, refetch } = useOrder(orderId);

  if (error instanceof ApiError && error.status === 404) {
    return <Notice title="There is no such order in your store">{backLink}</Notice>;
  }
  if (!order) {
    return error ? (
      <LoadFailed error={error} onRetry={() => void refetch()} />
    ) : (
      <Loading label="Loading the order" className="h-96" />
    );
  }
  const { status, promisedAt } = order;
  return (
    <>
      {backLink}
      <h1 className="mt-2 text-3xl font-extrabold">Order {shortId(order.id)}</h1>
      <p aria-live="polite" className="mt-1 text-lg">
        {isOnBoard(status) ? BOARD_TEXT[status] : STATUS_TEXT[status]}
        {isOnBoard(status) && promisedAt && <Due promisedAt={promisedAt} />}
      </p>
      <div className="mt-6 grid grid-cols-[minmax(0,1fr)] items-start gap-10 lg:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]">
        <div className="space-y-8">
          <Cancel order={order} />
          <Progress order={order} />
        </div>
        <Receipt order={order} title="On this order" />
      </div>
    </>
  );
}

function Due({ promisedAt }: { promisedAt: string }) {
  const { text, isLate } = timeLeft(promisedAt, useNow());
  return (
    <span className={isLate ? 'font-bold text-fault' : ''}>
      , due by {formatTime(promisedAt)} ({text})
    </span>
  );
}

function Cancel({ order }: { order: Order }) {
  const cancel = useCancelOrder(order.id);
  // Undefined until the question was asked once, so focus only returns to a button that had it.
  const [isAsking, setIsAsking] = useState<boolean>();
  const { status, totalPaise, payment } = order;

  const refundPaise = payment.refundedPaise + payment.refundPendingPaise;
  if (!managerCanCancel(status)) {
    return refundPaise > 0 ? (
      <p>
        {formatPaise(refundPaise)}{' '}
        {payment.refundPendingPaise > 0 ? 'is on its way back' : 'was refunded'} to the customer.
      </p>
    ) : null;
  }

  const isPaid = payment.status === 'CAPTURED';
  const owed = formatPaise(totalPaise - refundPaise);
  return (
    <div>
      {isAsking ? (
        <div role="group" aria-labelledby="sure" className="border-l-4 border-fault bg-panel p-4">
          <p id="sure" className="font-semibold">
            {isPaid ? `Cancel this order and refund ${owed}?` : 'Cancel this order?'}
          </p>
          <p className="mt-1 text-steel">
            {status === 'PICKING'
              ? 'The picker is told to put its items back.'
              : status === 'PACKED'
                ? 'Its items go back on sale, so someone has to put them on their shelves.'
                : 'Its items go back on sale.'}
          </p>
          <div className="mt-4 flex flex-wrap gap-3">
            <Button disabled={cancel.isPending} onClick={() => cancel.mutate()}>
              {cancel.isPending ? 'Cancelling' : isPaid ? 'Cancel and refund' : 'Cancel order'}
            </Button>
            {/* Focused first, so holding Enter down cannot cancel anything. */}
            <Button autoFocus look="quiet" onClick={() => setIsAsking(false)}>
              Keep the order
            </Button>
          </div>
        </div>
      ) : (
        <Button look="quiet" autoFocus={isAsking === false} onClick={() => setIsAsking(true)}>
          Cancel order
        </Button>
      )}
      {cancel.isError && (
        <p role="alert" className="mt-3 text-fault">
          {cancel.error.message}.
        </p>
      )}
    </div>
  );
}
