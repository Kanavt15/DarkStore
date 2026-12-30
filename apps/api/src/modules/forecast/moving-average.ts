import type { ForecastProvider } from './provider';

const HOURS_PER_DAY = 24;

/**
 * Expects each hour to be like the same hour of the days before, on average. Groceries
 * sell in daily waves, so an average over all hours would miss every peak. Two weeks of
 * history hold every weekday equally often, so weekends do not tip the result.
 */
export const movingAverage: ForecastProvider = {
  name: 'MOVING_AVERAGE',
  forecast(history, hours) {
    const expected = new Map(
      [...history.units].map(([productId, units]) => [
        productId,
        Array.from({ length: hours }, (_, ahead) => averageAt(units, history.hours + ahead)),
      ]),
    );
    return Promise.resolve(expected);
  },
};

/** The mean of the same hour on every earlier day there is a record of. */
function averageAt(units: number[], hour: number): number {
  let total = 0;
  let days = 0;
  for (let earlier = hour - HOURS_PER_DAY; earlier >= 0; earlier -= HOURS_PER_DAY) {
    if (earlier >= units.length) continue;
    total += units[earlier]!;
    days++;
  }
  return days === 0 ? 0 : total / days;
}
