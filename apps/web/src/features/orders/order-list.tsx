'use client';

import Link from 'next/link';
import { LoadFailed, Loading, Notice } from '@/components/states';
import { formatPaise } from '@/lib/money';
import { STATUS_TEXT } from './status';
import { useOrders } from './use-orders';

const date = new Intl.DateTimeFormat('en-IN', { dateStyle: 'medium', timeStyle: 'short' });

export function OrderList() {
  const orders = useOrders();
  if (orders.isError) {
    return <LoadFailed error={orders.error} onRetry={() => void orders.refetch()} />;
  }
  if (orders.isPending) return <Loading label="Loading your orders" className="h-96" />;
  if (orders.data.orders.length === 0) {
    return (
      <Notice title="You have not ordered yet">
        <Link href="/shop" className="font-semibold text-petrol underline underline-offset-4">
          Start in the shop
        </Link>
      </Notice>
    );
  }
  return (
    <>
      <h1 className="mb-6 text-3xl font-extrabold">Your orders</h1>
      <ul className="max-w-3xl divide-y divide-line border-y border-line">
        {orders.data.orders.map((order) => (
          <li key={order.id}>
            <Link
              href={`/shop/orders/${order.id}`}
              className="flex flex-wrap items-baseline justify-between gap-x-6 py-4 hover:bg-panel"
            >
              <span className="text-lg font-bold">{STATUS_TEXT[order.status]}</span>
              <span className="font-bold">{formatPaise(order.totalPaise)}</span>
              <span className="w-full text-steel">
                {date.format(new Date(order.createdAt))}, {order.unitCount}{' '}
                {order.unitCount === 1 ? 'item' : 'items'}
              </span>
            </Link>
          </li>
        ))}
      </ul>
    </>
  );
}
