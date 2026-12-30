import type { PutBack } from '@darkstore/contracts';
import { useEffect, useEffectEvent } from 'react';
import { Button } from '@/components/button';
import { ShelfTag } from '@/components/shelf-tag';
import { shortId } from '@/lib/short-id';
import { usePutBack } from './use-work';

/**
 * Bags of cancelled orders that still have to be emptied. Stays on the page while the list is
 * empty, because the last bag to go hands the focus on.
 */
export function PutBacks({
  putBacks,
  isUrgent = false,
  isBatch = false,
  onDone,
}: {
  putBacks: PutBack[];
  /** The bag is in this picker's hands. */
  isUrgent?: boolean;
  isBatch?: boolean;
  /** The bag and its button are gone, so the focus has to go somewhere else. */
  onDone: () => void;
}) {
  const putBack = usePutBack();
  const { isSuccess } = putBack;
  const handOn = useEffectEvent(onDone);
  useEffect(() => {
    if (isSuccess) handOn();
  }, [isSuccess]);

  return putBacks.map(({ orderId, bag, items }) => {
    const what = isBatch && bag !== null ? `Bag ${bag}` : `Order ${shortId(orderId)}`;
    const isBusy = putBack.isPending && putBack.variables === orderId;
    return (
      <div
        key={orderId}
        className={`mt-4 border-l-4 bg-panel p-4 ${isUrgent ? 'border-fault' : 'border-line'}`}
      >
        <p role={isUrgent ? 'alert' : undefined}>
          <strong>{what} was cancelled.</strong> Put {isUrgent ? 'what you found' : 'its items'}{' '}
          back on the shelves.
          {isBatch && ` This was order ${shortId(orderId)}.`}
        </p>
        <ul className="my-3 divide-y divide-line border-y border-line">
          {items.map((item) => (
            <li
              key={`${item.shelfCode} ${item.name} ${item.unit}`}
              className="flex items-center gap-4 py-2"
            >
              <ShelfTag code={item.shelfCode} />
              <span className="min-w-0 flex-1 leading-snug">
                {item.name} <span className="whitespace-nowrap text-steel">{item.unit}</span>
              </span>
              <strong>{item.qty}</strong>
            </li>
          ))}
        </ul>
        {putBack.isError && putBack.variables === orderId && (
          <p role="alert" className="mb-3 text-fault">
            Not saved. {putBack.error.message}.
          </p>
        )}
        <Button
          look="quiet"
          className="min-h-14 scroll-mb-52"
          aria-disabled={putBack.isPending}
          aria-label={`All back on the shelves, ${isBatch && bag !== null ? `bag ${bag}` : `order ${shortId(orderId)}`}`}
          onClick={() => !putBack.isPending && putBack.mutate(orderId)}
        >
          {isBusy ? 'Saving' : 'All back on the shelves'}
        </Button>
      </div>
    );
  });
}
