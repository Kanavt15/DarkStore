import { useSyncExternalStore } from 'react';

const STEP_MS = 5_000;

const subscribe = (notify: () => void) => {
  const timer = setInterval(notify, 1_000);
  return () => clearInterval(timer);
};
const now = () => Math.floor(Date.now() / STEP_MS) * STEP_MS;

/** The time, moving on every few seconds. */
export const useNow = (): number => useSyncExternalStore(subscribe, now, () => 0);
