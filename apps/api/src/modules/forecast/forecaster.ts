import type { ForecastSource } from '@darkstore/contracts';
import type { Database } from '@darkstore/db';
import type { Logger } from 'pino';
import { loadHistory } from './history';
import { movingAverage } from './moving-average';
import { HOUR_MS, type ForecastProvider, type HourlyDemand } from './provider';

export const FORECAST_HOURS = 24;

const KEEP_MS = 5 * 60 * 1000;
/** Also how long a service that is down is left alone before it is asked again. */
const KEEP_FALLBACK_MS = 60 * 1000;

export interface StoreForecast {
  source: ForecastSource;
  /** The hour the first number of each list is for. */
  from: Date;
  units: HourlyDemand;
  includesDemoHistory: boolean;
}

export type Forecaster = (storeId: string) => Promise<StoreForecast>;

/**
 * Forecasts the next day for a store. If the main provider fails, the moving average
 * answers instead, so a missing forecasting service never takes a page down with it.
 *
 * Answers are kept for a few minutes, because they only change when an hour ends, while
 * the pages showing them reload every second during a rush.
 */
export function createForecaster(deps: {
  db: Database;
  logger: Logger;
  /** Leave out to use the moving average alone. */
  provider?: ForecastProvider;
  now?: () => number;
}): Forecaster {
  const { db, logger, provider = movingAverage, now = Date.now } = deps;
  const kept = new Map<string, { hour: number; until: number; forecast: Promise<StoreForecast> }>();

  async function compute(storeId: string, hour: number): Promise<StoreForecast> {
    const from = new Date(hour);
    const { includesDemoHistory, ...history } = await loadHistory(db, storeId, from);
    const answer = async (source: ForecastProvider): Promise<StoreForecast> => ({
      source: source.name,
      from,
      units: await source.forecast(history, FORECAST_HOURS),
      includesDemoHistory,
    });
    try {
      return await answer(provider);
    } catch (error) {
      if (provider === movingAverage) throw error;
      logger.warn({ err: error, provider: provider.name }, 'Forecast failed; using the average');
      return answer(movingAverage);
    }
  }

  return (storeId) => {
    const hour = Math.floor(now() / HOUR_MS) * HOUR_MS;
    const known = kept.get(storeId);
    if (known && known.hour === hour && known.until > now()) return known.forecast;

    const forecast = compute(storeId, hour);
    const entry = { hour, until: Infinity, forecast };
    // Kept while it is still being worked out, so requests that come together share it.
    kept.set(storeId, entry);
    forecast.then(
      ({ source }) => {
        entry.until = now() + (source === provider.name ? KEEP_MS : KEEP_FALLBACK_MS);
      },
      () => {
        if (kept.get(storeId) === entry) kept.delete(storeId);
      },
    );
    return forecast;
  };
}
