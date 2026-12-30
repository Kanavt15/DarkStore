import { RUSH_HOUR, type RushHour as Rush } from '@darkstore/contracts';
import { Button } from '@/components/button';
import { formatTime } from '@/lib/due';
import { useRushHour } from './use-store';

/** Starts and stops the demo. It stays one button, so the keyboard focus stays on it. */
export function RushHour({ rushHour, now }: { rushHour: Rush | null; now: number }) {
  const change = useRushHour();
  // Nothing tells this page when the last minute is over, so it looks at the clock.
  const running = rushHour && Date.parse(rushHour.endsAt) > now ? rushHour : null;
  return (
    <section
      aria-label="Rush hour demo"
      className={`flex flex-wrap items-center gap-x-6 gap-y-2 ${
        running ? 'mt-4 border-l-4 border-petrol bg-panel p-4' : 'mt-3'
      }`}
    >
      <Button
        look="quiet"
        className={running ? 'order-last sm:ml-auto' : ''}
        aria-disabled={change.isPending}
        onClick={() => {
          if (!change.isPending) change.mutate(running ? 'stop' : 'start');
        }}
      >
        {running ? 'Stop the rush' : 'Simulate rush hour'}
      </Button>
      <p className={running ? '' : 'text-sm text-steel'}>
        {running ? (
          <>
            <strong>
              {running.sentOrders} of {running.plannedOrders}
            </strong>{' '}
            simulated orders are in. The rush lasts until {formatTime(running.endsAt)}.
          </>
        ) : (
          `Sends in ${RUSH_HOUR.orders} simulated orders over ${RUSH_HOUR.seconds / 60} minutes.`
        )}
      </p>
      {change.isError && (
        <p role="alert" className="w-full text-fault">
          {change.error.message}.
        </p>
      )}
    </section>
  );
}
