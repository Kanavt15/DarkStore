import type { PickerWork } from '@darkstore/contracts';
import type { Ref } from 'react';
import { Button } from '@/components/button';
import { useIsLive } from '@/features/realtime/realtime-provider';
import { timeLeft } from '@/lib/due';
import { shortId } from '@/lib/short-id';
import { useNow } from '@/lib/use-now';
import { useAcceptOrder } from './use-work';

export function OrderQueue({
  work,
  heading,
}: {
  work: PickerWork;
  heading: Ref<HTMLHeadingElement>;
}) {
  const { store, waiting, cancelledOrderIds } = work;
  const accept = useAcceptOrder();
  const now = useNow();
  const isLive = useIsLive();

  return (
    <div className="mx-auto max-w-2xl">
      <h1 ref={heading} tabIndex={-1} className="text-3xl font-extrabold outline-none">
        Orders to pick
      </h1>
      <p className="mt-1 text-steel">
        {store.name}
        {waiting.length > 0 && `, ${waiting.length} waiting`}
      </p>
      {!isLive && (
        <p role="status" className="mt-4 border-l-4 border-tape bg-panel p-4">
          Live updates are off. This page checks for orders every few seconds.
        </p>
      )}
      {cancelledOrderIds.length > 0 && (
        <p role="alert" className="mt-4 border-l-4 border-fault bg-panel p-4">
          Order {cancelledOrderIds.map(shortId).join(', ')} was cancelled. Put anything you picked
          back on its shelf.
        </p>
      )}
      {accept.isError && (
        <p role="alert" className="mt-4 border-l-4 border-fault bg-panel p-4">
          {accept.error.message}.
        </p>
      )}
      {waiting.length === 0 ? (
        <p className="mt-6 border-t border-line pt-6 text-lg">
          Nothing to pick right now. New orders appear here by themselves.
        </p>
      ) : (
        <ol className="mt-6 divide-y divide-line border-y border-line">
          {waiting.map((order, index) => {
            const due = timeLeft(order.promisedAt, now);
            return (
              <li key={order.id} className="flex items-center justify-between gap-4 py-4">
                <div className="min-w-0">
                  <p className={`text-xl font-bold ${due.isLate ? 'text-fault' : ''}`}>
                    {due.text}
                  </p>
                  <p className="text-steel">
                    {order.unitCount} {order.unitCount === 1 ? 'item' : 'items'}, order{' '}
                    {shortId(order.id)}
                  </p>
                </div>
                {/* The oldest order should go first, so its button stands out. */}
                <Button
                  look={index === 0 ? 'primary' : 'quiet'}
                  className="min-h-14 shrink-0 px-6"
                  aria-label={`Pick order ${shortId(order.id)}`}
                  disabled={accept.isPending}
                  onClick={() => accept.mutate(order.id)}
                >
                  {accept.isPending && accept.variables === order.id ? 'Taking it' : 'Pick'}
                </Button>
              </li>
            );
          })}
        </ol>
      )}
    </div>
  );
}
