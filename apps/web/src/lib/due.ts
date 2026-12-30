const MINUTE_MS = 60_000;

const clock = new Intl.DateTimeFormat('en-IN', { hour: 'numeric', minute: '2-digit' });
const day = new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'long' });
export const formatTime = (iso: string): string => clock.format(new Date(iso));

/** A time within the coming day, which may be tomorrow by then. */
export function formatMoment(iso: string, now: number): string {
  const isToday = new Date(iso).toDateString() === new Date(now).toDateString();
  return isToday ? formatTime(iso) : `${formatTime(iso)} tomorrow`;
}

/** A time that has passed, with the day if that was not today. */
export function formatPast(iso: string, now: number): string {
  const isToday = new Date(iso).toDateString() === new Date(now).toDateString();
  return isToday ? `at ${formatTime(iso)}` : `on ${day.format(new Date(iso))}`;
}

/** How long is left until a promise runs out, in words. */
export function timeLeft(promisedAt: string, now: number): { text: string; isLate: boolean } {
  const ms = new Date(promisedAt).getTime() - now;
  if (ms < 0) return { text: `${Math.ceil(-ms / MINUTE_MS)} min late`, isLate: true };
  const minutes = Math.floor(ms / MINUTE_MS);
  return { text: minutes === 0 ? 'Under a minute left' : `${minutes} min left`, isLate: false };
}
