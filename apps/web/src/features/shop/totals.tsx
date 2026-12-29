import { formatPaise } from '@/lib/money';

export function Totals({
  subtotalPaise,
  deliveryFeePaise,
  totalPaise,
}: {
  subtotalPaise: number;
  deliveryFeePaise: number;
  totalPaise: number;
}) {
  return (
    <dl className="grid grid-cols-[1fr_auto] gap-y-1">
      <dt>Items</dt>
      <dd className="text-right">{formatPaise(subtotalPaise)}</dd>
      <dt>Delivery</dt>
      <dd className="text-right">{deliveryFeePaise ? formatPaise(deliveryFeePaise) : 'Free'}</dd>
      <dt className="border-t border-line pt-2 text-lg font-bold">Total</dt>
      <dd className="border-t border-line pt-2 text-right text-lg font-bold">
        {formatPaise(totalPaise)}
      </dd>
    </dl>
  );
}
