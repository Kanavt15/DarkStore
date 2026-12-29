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
] as const;
export type Journey = (typeof JOURNEYS)[number];

const onEachScreen = (name: string) => [`${name}-desktop`, `${name}-phone`];

/** One customer per journey and screen size. */
export const SHOPPERS = JOURNEYS.flatMap(onEachScreen);
/** A picker can hold one order at a time, so each screen size has its own. */
export const PICKERS = onEachScreen('picker');
export const testEmail = (name: string) => `${name}@darkstore.test`;
