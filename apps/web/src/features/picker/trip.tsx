import type { BaggedOrder, PickItem, PickTrip, PutBack } from '@darkstore/contracts';
import {
  createContext,
  useContext,
  useMemo,
  useState,
  type MouseEvent,
  type RefObject,
} from 'react';
import { Button } from '@/components/button';
import { ShelfTag } from '@/components/shelf-tag';
import { LoadFailed, Loading } from '@/components/states';
import { StorePlan } from '@/features/store-plan/store-plan';
import { useStorePlan } from '@/features/store-plan/use-store-plan';
import { timeLeft } from '@/lib/due';
import { count } from '@/lib/number';
import { shortId } from '@/lib/short-id';
import { useNow } from '@/lib/use-now';
import { HandBack } from './hand-back';
import { PutBacks } from './put-backs';
import { usePackOrder, useResolveItem } from './use-work';

/** The bag an item belongs in, or nothing when the trip is for one order. */
const BagContext = createContext<(orderId: string) => number | undefined>(() => undefined);
const useBag = (orderId: string) => useContext(BagContext)(orderId);

/** The orders still to be packed. */
function titleOf({ orders, bagCount }: PickTrip): string {
  if (orders.length > 1) return `${orders.length} orders, ${orders.length} bags`;
  const { id, bag } = orders[0]!;
  return `Order ${shortId(id)}${bagCount > 1 ? `, bag ${bag}` : ''}`;
}

export function Trip({
  trip,
  calledOff,
  putBacks,
  heading,
}: {
  trip: PickTrip;
  calledOff: BaggedOrder[];
  putBacks: PutBack[];
  heading: RefObject<HTMLHeadingElement | null>;
}) {
  const [chosenId, setChosenId] = useState<string>();
  const { items, orders, bagCount } = trip;
  const isBatch = bagCount > 1;
  const earliest = orders.map((order) => order.promisedAt).sort()[0]!;
  const due = timeLeft(earliest, useNow());
  const doneCount = items.filter((item) => item.isResolved).length;
  // The picker can jump to any item; otherwise the next open one comes up.
  const current =
    items.find((item) => item.id === chosenId) ?? items.find((item) => !item.isResolved);

  const bagOf = (orderId: string) =>
    isBatch ? orders.find((order) => order.id === orderId)?.bag : undefined;

  return (
    <BagContext value={bagOf}>
      {/* On phones the buttons are fixed to the bottom, within reach of a thumb. */}
      <div className="max-lg:pb-48">
        <div className="flex flex-wrap items-baseline justify-between gap-x-6">
          <h1 ref={heading} tabIndex={-1} className="text-2xl font-extrabold outline-none">
            {titleOf(trip)}
          </h1>
          <p className={`text-lg font-bold ${due.isLate ? 'text-fault' : ''}`}>{due.text}</p>
        </div>
        <Progress items={items} currentId={current?.id} />
        <p className="mt-1 text-sm text-steel">
          {doneCount} of {items.length} done
        </p>
        {calledOff.map(({ id, bag }) => (
          <p key={id} role="alert" className="mt-4 border-l-4 border-fault bg-panel p-4">
            <strong>Bag {bag} was cancelled.</strong> There is nothing in it to put back. This was
            order {shortId(id)}.
          </p>
        ))}
        {orders
          .filter((order) => order.baggedCount > 0)
          .map(({ id, bag, baggedCount }) => (
            <p key={id} className="mt-4 border-l-4 border-tape bg-panel p-4">
              <strong>{isBatch ? `Bag ${bag}` : 'This order'} was started before.</strong> Take its
              bag from the packing station, with {count(baggedCount, 'item')} in it.
            </p>
          ))}

        <div className="mt-5 grid grid-cols-[minmax(0,1fr)] items-start gap-8 lg:grid-cols-2">
          <div>
            <div className="border-t-8 border-petrol bg-panel p-5">
              {current ? (
                <CurrentItem
                  // A fresh start for every item, so a half-made choice never carries over.
                  key={current.id}
                  item={current}
                  onSaved={() => setChosenId(undefined)}
                />
              ) : (
                <Finish
                  key={orders[0]!.id}
                  order={orders[0]!}
                  items={items}
                  bagsLeft={orders.length}
                />
              )}
            </div>
            {/* Below what comes next, because this can wait until the end of the trip. */}
            <PutBacks
              putBacks={putBacks.filter((putBack) => putBack.bag !== null)}
              isUrgent
              isBatch={isBatch}
              onDone={() => heading.current?.focus()}
            />
          </div>
          <div className="space-y-6">
            <ItemList items={items} currentId={current?.id} onChoose={setChosenId} />
            <Floor trip={trip} current={current} />
            <HandBack trip={trip} />
          </div>
        </div>
      </div>
    </BagContext>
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
  const bag = useBag(item.orderId);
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
        <p className="mt-3 text-2xl font-extrabold">
          Take {qty}
          {bag && (
            <>
              , put in <BagTag bag={bag} />
            </>
          )}
        </p>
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

/** Written the way the picker marks the real bag. */
function BagTag({ bag }: { bag: number }) {
  return (
    <span className="inline-block rounded-sm bg-petrol px-2 pt-1 leading-tight font-bold whitespace-nowrap text-panel">
      bag {bag}
    </span>
  );
}

/** Packs one order. On a trip with several, the next one follows when this is done. */
function Finish({
  order,
  items,
  bagsLeft,
}: {
  order: BaggedOrder;
  items: PickItem[];
  bagsLeft: number;
}) {
  const pack = usePackOrder();
  const bag = useBag(order.id);
  const own = items.filter((item) => item.orderId === order.id);
  const found = own.reduce((total, item) => total + item.pickedQty, 0);
  const missing = own.reduce((total, item) => total + item.missingQty, 0);
  const what = bag ? `bag ${bag}` : 'the bag';

  return (
    <>
      <div aria-live="polite">
        <h2 className="text-2xl font-bold">
          {found === 0
            ? `Nothing was found${bag ? ` for bag ${bag}` : ''}`
            : bag
              ? `Pack bag ${bag}`
              : 'Everything is checked'}
        </h2>
        {bag && (
          <p className="text-steel">
            Order {shortId(order.id)}
            {bagsLeft > 1 && `, ${bagsLeft} bags to go`}
          </p>
        )}
        <p className="mt-2">
          {found === 0
            ? 'The order will be cancelled and the customer refunded in full.'
            : missing === 0
              ? `Pack all ${found} and leave ${what} at the packing station.`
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
          onClick={() => pack.mutate(order.id)}
        >
          {found === 0 ? 'Cancel order' : bag ? `Finish bag ${bag}` : 'Finish packing'}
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
      <p className="text-steel">In the order you walk past them.</p>
      <ol className="mt-2 divide-y divide-line border-y border-line">
        {items.map((item) => (
          <ItemRow
            key={item.id}
            item={item}
            isCurrent={item.id === currentId}
            onChoose={() => onChoose(item.id)}
          />
        ))}
      </ol>
    </section>
  );
}

function ItemRow({
  item,
  isCurrent,
  onChoose,
}: {
  item: PickItem;
  isCurrent: boolean;
  onChoose: () => void;
}) {
  const bag = useBag(item.orderId);
  return (
    <li>
      <button
        type="button"
        aria-current={isCurrent || undefined}
        className="flex min-h-14 w-full cursor-pointer scroll-mb-48 items-center gap-4 py-2 text-left hover:bg-panel"
        onClick={onChoose}
      >
        <ShelfTag code={item.shelfCode} active={isCurrent} />
        <span className="min-w-0 flex-1 leading-snug">
          {item.name} <span className="whitespace-nowrap text-steel">{item.unit}</span>
        </span>
        <span className={`text-right ${item.isResolved ? 'text-steel' : 'font-bold'}`}>
          {item.isResolved ? outcome(item) : `Take ${item.qty}`}
          {bag && <span className="block text-sm font-normal text-steel">bag {bag}</span>}
        </span>
      </button>
    </li>
  );
}

function Floor({ trip, current }: { trip: PickTrip; current: PickItem | undefined }) {
  const plan = useStorePlan();
  const { items, walk, isReplanned, distance, cartOrderDistance } = trip;
  const open = items.filter((item) => !item.isResolved);
  const walkers = useMemo(() => [{ id: 'me', name: 'You', walk }], [walk]);
  return (
    <section aria-labelledby="route">
      <h2 id="route" className="text-xl font-bold">
        Your route
      </h2>
      {isReplanned ? (
        <p className="mb-3 text-steel">
          Planned again when an order left your trip. {walk.path.length - 1} m to go.
        </p>
      ) : (
        distance !== null &&
        cartOrderDistance !== null && (
          <p className="mb-3 text-steel">
            Optimized route of {distance} m
            {cartOrderDistance > distance && `, instead of ${cartOrderDistance} m in cart order`}.
          </p>
        )
      )}
      {plan.isError ? (
        <LoadFailed error={plan.error} onRetry={() => void plan.refetch()} />
      ) : plan.isPending ? (
        <Loading label="Loading the floor plan" className="aspect-[28/16]" />
      ) : (
        <StorePlan
          plan={plan.data}
          flagged={new Set(open.map((item) => item.shelfCode))}
          selected={current?.shelfCode}
          walkers={walkers}
          description={
            current
              ? `Floor plan of the store with your route. Shelf ${current.shelfCode} is marked.`
              : 'Floor plan of the store with the way back to the packing station.'
          }
        />
      )}
      {open.length > 0 && (
        <p className="mt-2 flex items-center gap-2 text-sm text-steel">
          <span aria-hidden className="size-3.5 shrink-0 bg-tape" />
          Still to visit. The outlined shelf is the current one. Your position is simulated from the
          items you checked.
        </p>
      )}
    </section>
  );
}
