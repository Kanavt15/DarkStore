import type { PickerWork, WaitingOrder } from '@darkstore/contracts';
import { useRef, type ReactNode, type RefObject } from 'react';
import { Button } from '@/components/button';
import { useIsLive } from '@/features/realtime/realtime-provider';
import { timeLeft } from '@/lib/due';
import { count } from '@/lib/number';
import { shortId } from '@/lib/short-id';
import { useNow } from '@/lib/use-now';
import { PutBacks } from './put-backs';
import { useStartTrip } from './use-work';

export function OrderQueue({
  work,
  heading,
}: {
  work: PickerWork;
  heading: RefObject<HTMLHeadingElement | null>;
}) {
  const { store, waiting, calledOff, putBacks, suggested } = work;
  const toPutBack = useRef<HTMLHeadingElement>(null);
  const start = useStartTrip();
  const isLive = useIsLive();

  const isStarting = (...ids: string[]) => start.isPending && start.variables.join() === ids.join();
  const batch = suggested.length > 1 ? waiting.filter(({ id }) => suggested.includes(id)) : [];
  const rest = waiting.filter((order) => !batch.includes(order));
  const own = putBacks.filter((putBack) => putBack.bag !== null);
  const others = putBacks.filter((putBack) => putBack.bag === null);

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
      {calledOff.length > 0 && (
        <p role="alert" className="mt-4 border-l-4 border-fault bg-panel p-4">
          Order {calledOff.map(({ id }) => shortId(id)).join(', ')} was cancelled. Its bag was still
          empty, so there is nothing to put back.
        </p>
      )}
      <PutBacks putBacks={own} isUrgent onDone={() => heading.current?.focus()} />
      {start.isError && (
        <p role="alert" className="mt-4 border-l-4 border-fault bg-panel p-4">
          {start.error.message}.
        </p>
      )}
      {waiting.length === 0 && (
        <p className="mt-6 border-t border-line pt-6 text-lg">
          Nothing to pick right now. New orders appear here by themselves.
        </p>
      )}

      {batch.length > 0 && (
        <section
          aria-labelledby="batch"
          className="mt-6 border-t-8 border-petrol bg-panel px-5 pt-4 pb-2"
        >
          <h2 id="batch" className="text-xl font-bold">
            {batch.length} small orders, one walk
          </h2>
          <p className="text-steel">Take a bag for each. The route covers them all.</p>
          {/* Above the list, so it stays put when another small order joins. */}
          <Button
            className="mt-4 min-h-14 w-full text-lg"
            disabled={start.isPending}
            onClick={() => start.mutate(batch.map(({ id }) => id))}
          >
            {isStarting(...batch.map(({ id }) => id))
              ? 'Taking them'
              : `Pick all ${batch.length} together`}
          </Button>
          <ol className="mt-2 divide-y divide-line">
            {batch.map((order) => (
              <Waiting key={order.id} order={order}>
                <Button
                  look="quiet"
                  className="min-h-14 shrink-0"
                  aria-label={`Only this one, order ${shortId(order.id)}`}
                  disabled={start.isPending}
                  onClick={() => start.mutate([order.id])}
                >
                  {isStarting(order.id) ? 'Taking it' : 'Only this one'}
                </Button>
              </Waiting>
            ))}
          </ol>
        </section>
      )}

      {rest.length > 0 && (
        <ol className="mt-6 divide-y divide-line border-y border-line">
          {rest.map((order, index) => (
            <Waiting key={order.id} order={order}>
              {/* The oldest order should go first, so its button stands out. */}
              <Button
                look={index === 0 && batch.length === 0 ? 'primary' : 'quiet'}
                className="min-h-14 shrink-0 px-6"
                aria-label={`Pick order ${shortId(order.id)}`}
                disabled={start.isPending}
                onClick={() => start.mutate([order.id])}
              >
                {isStarting(order.id) ? 'Taking it' : 'Pick'}
              </Button>
            </Waiting>
          ))}
        </ol>
      )}

      <section aria-labelledby="put-backs" hidden={others.length === 0} className="mt-10">
        <h2 id="put-backs" ref={toPutBack} tabIndex={-1} className="text-xl font-bold outline-none">
          To put back
        </h2>
        <p className="text-steel">Bags of cancelled orders, at the packing station.</p>
        <PutBacks
          putBacks={others}
          onDone={() => (others.length > 0 ? toPutBack : heading).current?.focus()}
        />
      </section>
    </div>
  );
}

function Waiting({ order, children }: { order: WaitingOrder; children: ReactNode }) {
  const due = timeLeft(order.promisedAt, useNow());
  return (
    <li className="flex items-center justify-between gap-4 py-4">
      <div className="min-w-0">
        <p className={`text-xl font-bold ${due.isLate ? 'text-fault' : ''}`}>{due.text}</p>
        <p className="text-steel">
          {order.unitCount} {order.unitCount === 1 ? 'item' : 'items'},{' '}
          <span className="whitespace-nowrap">order {shortId(order.id)}</span>
        </p>
        {order.baggedCount > 0 && (
          <p className="text-sm text-steel">
            {count(order.baggedCount, 'item')} already in its bag at the packing station
          </p>
        )}
      </div>
      {children}
    </li>
  );
}
