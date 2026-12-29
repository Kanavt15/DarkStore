import type { PickItem, PickTrip } from '@darkstore/contracts';
import { useState, type MouseEvent, type Ref } from 'react';
import { Button } from '@/components/button';
import { ShelfTag } from '@/components/shelf-tag';
import { LoadFailed, Loading } from '@/components/states';
import { StorePlan } from '@/features/store-plan/store-plan';
import { useStorePlan } from '@/features/store-plan/use-store-plan';
import { timeLeft } from '@/lib/due';
import { shortId } from '@/lib/short-id';
import { useNow } from '@/lib/use-now';
import { usePackOrder, useResolveItem } from './use-work';

export function Trip({ trip, heading }: { trip: PickTrip; heading: Ref<HTMLHeadingElement> }) {
  const [chosenId, setChosenId] = useState<string>();
  const { items } = trip;
  const order = trip.orders[0]!;
  const due = timeLeft(order.promisedAt, useNow());
  const doneCount = items.filter((item) => item.isResolved).length;
  // The picker can jump to any item; otherwise the next open one comes up.
  const current =
    items.find((item) => item.id === chosenId) ?? items.find((item) => !item.isResolved);

  return (
    // On phones the buttons are fixed to the bottom, within reach of a thumb.
    <div className="max-lg:pb-48">
      <div className="flex flex-wrap items-baseline justify-between gap-x-6">
        <h1 ref={heading} tabIndex={-1} className="text-2xl font-extrabold outline-none">
          Order {shortId(order.id)}
        </h1>
        <p className={`text-lg font-bold ${due.isLate ? 'text-fault' : ''}`}>{due.text}</p>
      </div>
      <Progress items={items} currentId={current?.id} />
      <p className="mt-1 text-sm text-steel">
        {doneCount} of {items.length} done
      </p>

      <div className="mt-5 grid grid-cols-[minmax(0,1fr)] items-start gap-8 lg:grid-cols-2">
        <div className="border-t-8 border-petrol bg-panel p-5">
          {current ? (
            <CurrentItem
              // A fresh start for every item, so a half-made choice never carries over.
              key={current.id}
              item={current}
              onSaved={() => setChosenId(undefined)}
            />
          ) : (
            <Finish orderId={order.id} items={items} />
          )}
        </div>
        <div className="space-y-6">
          <ItemList items={items} currentId={current?.id} onChoose={setChosenId} />
          <Floor items={items} current={current} />
        </div>
      </div>
    </div>
  );
}

/** One mark per item, in walking order. */
function Progress({ items, currentId }: { items: PickItem[]; currentId: string | undefined }) {
  return (
    <div aria-hidden className="mt-3 flex gap-1">
      {items.map((item) => (
        <span
          key={item.id}
          className={`h-2.5 flex-1 ${
            item.id === currentId
              ? 'bg-ink'
              : !item.isResolved
                ? 'bg-line'
                : item.missingQty > 0
                  ? 'bg-tape'
                  : 'bg-petrol'
          }`}
        />
      ))}
    </div>
  );
}

const actionBar =
  'space-y-3 max-lg:fixed max-lg:inset-x-0 max-lg:bottom-0 max-lg:z-10 max-lg:border-t max-lg:border-line max-lg:bg-panel max-lg:px-4 max-lg:py-3 lg:mt-6';
const bigButton = 'min-h-14 w-full text-lg';

function CurrentItem({ item, onSaved }: { item: PickItem; onSaved: () => void }) {
  const resolve = useResolveItem();
  const [found, setFound] = useState<number>();
  const { qty } = item;

  const save = (pickedQty: number) =>
    resolve.mutate(
      { itemId: item.id, pickedQty, missingQty: qty - pickedQty },
      { onSuccess: onSaved },
    );
  /** The second tap of a double tap lands on the next item, so it is ignored. */
  const once = (action: () => void) => (event: MouseEvent) => {
    if (event.detail <= 1) action();
  };

  return (
    <>
      <div aria-live="polite" aria-atomic>
        <p className="text-7xl leading-none font-extrabold tracking-tight">
          <span className="sr-only">Shelf </span>
          {item.shelfCode}
        </p>
        <h2 className="mt-4 text-2xl leading-snug font-bold">{item.name}</h2>
        <p className="text-steel">{item.unit}</p>
        <p className="mt-3 text-2xl font-extrabold">Take {qty}</p>
        {item.isResolved && <p className="mt-1 text-steel">Saved as: {outcome(item)}.</p>}
      </div>

      <div className={actionBar}>
        {resolve.isError && (
          <p role="alert" className="text-fault">
            Not saved. {resolve.error.message}.
          </p>
        )}
        {found === undefined ? (
          <>
            <Button
              className={bigButton}
              aria-disabled={resolve.isPending}
              onClick={once(() => !resolve.isPending && save(qty))}
            >
              {qty === 1 ? 'Got it' : `Got all ${qty}`}
            </Button>
            <Button
              look="quiet"
              className={bigButton}
              onClick={once(() => (qty === 1 ? save(0) : setFound(qty - 1)))}
            >
              {qty === 1 ? 'Not on the shelf' : 'Some are missing'}
            </Button>
          </>
        ) : (
          <>
            <div className="flex items-center justify-between gap-4">
              <p id="found-label" className="font-semibold">
                How many did you find?
              </p>
              <div role="group" aria-labelledby="found-label" className="flex items-center">
                <Button
                  look="quiet"
                  className="size-14 text-2xl"
                  aria-label="One less"
                  disabled={found === 0}
                  onClick={() => setFound(found - 1)}
                >
                  −
                </Button>
                <output className="w-14 pt-1 text-center text-2xl font-extrabold">{found}</output>
                <Button
                  look="quiet"
                  className="size-14 text-2xl"
                  aria-label="One more"
                  disabled={found === qty - 1}
                  onClick={() => setFound(found + 1)}
                >
                  +
                </Button>
              </div>
            </div>
            <div className="flex gap-3">
              <Button look="quiet" className="min-h-14" onClick={() => setFound(undefined)}>
                Back
              </Button>
              <Button
                className={bigButton}
                aria-disabled={resolve.isPending}
                onClick={once(() => !resolve.isPending && save(found))}
              >
                Save {qty - found} missing
              </Button>
            </div>
          </>
        )}
      </div>
    </>
  );
}

function Finish({ orderId, items }: { orderId: string; items: PickItem[] }) {
  const pack = usePackOrder();
  const found = items.reduce((total, item) => total + item.pickedQty, 0);
  const missing = items.reduce((total, item) => total + item.missingQty, 0);

  return (
    <>
      <div aria-live="polite">
        <h2 className="text-2xl font-bold">
          {found === 0 ? 'Nothing was found' : 'Everything is checked'}
        </h2>
        <p className="mt-2">
          {found === 0
            ? 'The order will be cancelled and the customer refunded in full.'
            : missing === 0
              ? `Pack all ${found} and leave the bag at the packing station.`
              : `Pack the ${found} you found. The customer is refunded for the ${missing} missing.`}
        </p>
      </div>
      <div className={actionBar}>
        {pack.isError && (
          <p role="alert" className="text-fault">
            Not finished. {pack.error.message}.
          </p>
        )}
        <Button
          className={bigButton}
          disabled={pack.isPending}
          onClick={() => pack.mutate(orderId)}
        >
          {found === 0 ? 'Cancel order' : 'Finish packing'}
        </Button>
      </div>
    </>
  );
}

function outcome({ pickedQty, missingQty }: PickItem): string {
  if (missingQty === 0) return `${pickedQty} found`;
  return pickedQty === 0 ? `${missingQty} missing` : `${pickedQty} found, ${missingQty} missing`;
}

function ItemList({
  items,
  currentId,
  onChoose,
}: {
  items: PickItem[];
  currentId: string | undefined;
  onChoose: (id: string) => void;
}) {
  return (
    <section aria-labelledby="all-items">
      <h2 id="all-items" className="text-xl font-bold">
        All items
      </h2>
      <ul className="mt-2 divide-y divide-line border-y border-line">
        {items.map((item) => (
          <li key={item.id}>
            <button
              type="button"
              aria-current={item.id === currentId || undefined}
              className="flex min-h-14 w-full cursor-pointer scroll-mb-48 items-center gap-4 py-2 text-left hover:bg-panel"
              onClick={() => onChoose(item.id)}
            >
              <ShelfTag code={item.shelfCode} active={item.id === currentId} />
              <span className="min-w-0 flex-1 leading-snug">
                {item.name} <span className="whitespace-nowrap text-steel">{item.unit}</span>
              </span>
              <span className={`text-right ${item.isResolved ? 'text-steel' : 'font-bold'}`}>
                {item.isResolved ? outcome(item) : `Take ${item.qty}`}
              </span>
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}

function Floor({ items, current }: { items: PickItem[]; current: PickItem | undefined }) {
  const plan = useStorePlan();
  const open = items.filter((item) => !item.isResolved);
  return (
    <section aria-label="Floor plan">
      {plan.isError ? (
        <LoadFailed error={plan.error} onRetry={() => void plan.refetch()} />
      ) : plan.isPending ? (
        <Loading label="Loading the floor plan" className="aspect-[28/16]" />
      ) : (
        <StorePlan
          plan={plan.data}
          flagged={new Set(open.map((item) => item.shelfCode))}
          selected={current?.shelfCode}
          description={
            current
              ? `Floor plan of the store with shelf ${current.shelfCode} marked.`
              : 'Floor plan of the store. There are no shelves left to visit.'
          }
        />
      )}
      {open.length > 0 && (
        <p className="mt-2 flex items-center gap-2 text-sm text-steel">
          <span aria-hidden className="size-3.5 bg-tape" />
          Still to visit. The outlined shelf is the current one.
        </p>
      )}
    </section>
  );
}
