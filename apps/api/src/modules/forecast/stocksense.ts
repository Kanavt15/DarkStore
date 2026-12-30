import { z } from 'zod';
import type { ForecastProvider } from './provider';

/** A manager is waiting for the page, and an average is ready to take over. */
const TIMEOUT_MS = 3_000;

/*
 * StockSense is a separate service that does not exist yet. This is the contract it has
 * to meet, described in docs/architecture.md:
 *
 *   POST {STOCKSENSE_URL}/forecast
 *   { from: "2026-12-16T10:00:00.000Z", hours: 24, products: [{ productId, units: [0, 2, ...] }] }
 *   200 { products: [{ productId, units: [0.4, 1.9, ...] }] }
 *
 * The history is part of the request, so the service needs no access to this database.
 */
const responseSchema = z.object({
  products: z.array(z.object({ productId: z.string(), units: z.array(z.number().min(0)) })),
});

export function createStockSense(url: string, timeoutMs = TIMEOUT_MS): ForecastProvider {
  return {
    name: 'STOCKSENSE',
    async forecast(history, hours) {
      const response = await fetch(`${url.replace(/\/$/, '')}/forecast`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          from: history.from.toISOString(),
          hours,
          products: [...history.units].map(([productId, units]) => ({ productId, units })),
        }),
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (!response.ok) throw new Error(`StockSense answered with status ${response.status}`);

      const { products } = responseSchema.parse(await response.json());
      const expected = new Map(products.map(({ productId, units }) => [productId, units]));
      // A gap would look like "nothing will sell", so an incomplete answer is no answer.
      for (const productId of history.units.keys()) {
        if (expected.get(productId)?.length !== hours) {
          throw new Error(`StockSense left out hours of product ${productId}`);
        }
      }
      return expected;
    },
  };
}
