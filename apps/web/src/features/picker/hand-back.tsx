import type { PickTrip } from '@darkstore/contracts';
import { useEffect, useRef, useState } from 'react';
import { Button } from '@/components/button';
import { shortId } from '@/lib/short-id';
import { useHandBack } from './use-work';

/** On phones the lower part of the screen is covered, so a focused button stays above that. */
const bigButton = 'min-h-14 scroll-mb-52';

/** Gives orders back to the queue, for a picker who cannot finish them. */
export function HandBack({ trip }: { trip: PickTrip }) {
  const handBack = useHandBack();
  const heading = useRef<HTMLHeadingElement>(null);
  const [askingId, setAskingId] = useState<string>();
  /** The button that gets the focus back when its question goes away unanswered. */
  const [keptId, setKeptId] = useState<string>();
  const isBatch = trip.bagCount > 1;

  // The button that was pressed is gone, unless the whole trip is.
  const { isSuccess } = handBack;
  useEffect(() => {
    if (isSuccess) heading.current?.focus({ preventScroll: true });
  }, [isSuccess]);

  return (
    <section aria-labelledby="hand-back">
      <h2 id="hand-back" ref={heading} tabIndex={-1} className="text-xl font-bold outline-none">
        If you cannot finish
      </h2>
      <p className="text-steel">Somebody else can go on from where you stopped.</p>
      <ul className="mt-3 space-y-3">
        {trip.orders.map(({ id, bag }) => {
          const name = isBatch ? `bag ${bag}` : `order ${shortId(id)}`;
          const hasGoods = trip.items.some((item) => item.orderId === id && item.pickedQty > 0);
          if (id !== askingId) {
            return (
              <li key={id}>
                <Button
                  look="quiet"
                  className={bigButton}
                  autoFocus={id === keptId}
                  onClick={() => {
                    handBack.reset();
                    setAskingId(id);
                  }}
                >
                  Hand back {name}
                </Button>
              </li>
            );
          }
          return (
            <li key={id}>
              <div
                role="group"
                aria-labelledby="hand-back-sure"
                className="border-l-4 border-tape bg-panel p-4"
              >
                <p id="hand-back-sure" className="font-semibold">
                  Hand back {name}?
                </p>
                <p className="mt-1">
                  {hasGoods
                    ? 'Bring the bag to the packing station first. What you found stays in it.'
                    : 'Its bag is still empty, so there is nothing to bring back.'}
                </p>
                {handBack.isError && (
                  <p role="alert" className="mt-2 text-fault">
                    Not handed back. {handBack.error.message}.
                  </p>
                )}
                <div className="mt-4 flex flex-wrap gap-3">
                  <Button
                    className={bigButton}
                    aria-disabled={handBack.isPending}
                    onClick={() => !handBack.isPending && handBack.mutate(id)}
                  >
                    {handBack.isPending ? 'Handing it back' : 'Hand it back'}
                  </Button>
                  {/* Focused first, so holding Enter down cannot hand anything back. */}
                  <Button
                    autoFocus
                    look="quiet"
                    className={bigButton}
                    onClick={() => {
                      setAskingId(undefined);
                      setKeptId(id);
                    }}
                  >
                    Keep picking
                  </Button>
                </div>
              </div>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
