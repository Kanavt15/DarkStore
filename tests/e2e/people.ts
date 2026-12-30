const JOURNEYS = [
  'buys',
  'declined',
  'cancels',
  'shortage',
  'visitor',
  'scanned',
  'delivered',
  'reconnects',
  'renews',
  'waits',
  'gives-up',
] as const;
export type Journey = (typeof JOURNEYS)[number];

const onEachScreen = (name: string) => [`${name}-desktop`, `${name}-phone`];

/** For the tests that need the store to themselves. */
export const QUIET_SHOPPERS = [
  'first-small-order',
  'second-small-order',
  'short-order',
  'waiting-order',
] as const;
export const QUIET_PICKER = 'quiet-picker';

/** One customer per journey and screen size. */
export const SHOPPERS = [...JOURNEYS.flatMap(onEachScreen), ...QUIET_SHOPPERS];
/** A picker can make one trip at a time, so each test and screen size has its own. */
export const PICKERS = [
  ...['picker', 'starts', 'finishes', 'empties'].flatMap(onEachScreen),
  QUIET_PICKER,
];
export const testEmail = (name: string) => `${name}@darkstore.test`;
