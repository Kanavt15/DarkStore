import type { ForecastSource } from '@darkstore/contracts';

export const HOUR_MS = 60 * 60 * 1000;

/** What a store sold, hour by hour, up to the hour that is still going on. */
export interface DemandHistory {
  /** The hour of the first number. Not earlier than the store's first recorded sale. */
  from: Date;
  /** How many hours there are, which is the length of every list below. */
  hours: number;
  /** Units sold in each hour, by product. Products that never sold are left out. */
  units: Map<string, number[]>;
}

/** Units expected in each of the coming hours, by product. Nothing is expected of the others. */
export type HourlyDemand = Map<string, number[]>;

/** Predicts sales. The first hour it answers for is the one right after the history. */
export interface ForecastProvider {
  readonly name: ForecastSource;
  forecast(history: DemandHistory, hours: number): Promise<HourlyDemand>;
}
