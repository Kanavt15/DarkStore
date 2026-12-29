const JOURNEYS = ['buys', 'declined', 'cancels', 'shortage', 'visitor', 'scanned'] as const;
export type Journey = (typeof JOURNEYS)[number];

/** One customer per journey and screen size. */
export const SHOPPERS = JOURNEYS.flatMap((journey) => [`${journey}-desktop`, `${journey}-phone`]);
export const shopperEmail = (name: string) => `${name}@darkstore.test`;
