import { z } from 'zod';
import { stockLevelSchema, storeRef } from './overview';

export const FORECAST_SOURCES = ['MOVING_AVERAGE', 'STOCKSENSE'] as const;
export type ForecastSource = (typeof FORECAST_SOURCES)[number];

const restockItemSchema = stockLevelSchema.extend({
  /** Units expected to sell in the hours the forecast covers. */
  expectedUnits: z.number(),
  /** Enough to still be above the alert level after those hours. */
  suggestedUnits: z.int().positive(),
  /** When the shelf is expected to be empty, if that is within those hours. */
  emptyAt: z.iso.datetime().nullable(),
});
export type RestockItem = z.infer<typeof restockItemSchema>;

/** What a manager should bring in, the most urgent first. */
export const restockPlanSchema = z.object({
  store: storeRef,
  forecast: z.object({
    source: z.enum(FORECAST_SOURCES),
    /** The hour the first number below is for. */
    from: z.iso.datetime(),
    /** Units expected to sell in the whole store, hour by hour. */
    hourlyUnits: z.array(z.number()),
    /** The demo store comes with made-up sales, which must not pass for real ones. */
    includesDemoHistory: z.boolean(),
  }),
  items: z.array(restockItemSchema),
});
export type RestockPlan = z.infer<typeof restockPlanSchema>;

/** A delivery that has arrived. */
export const restockRequestSchema = z.object({
  items: z
    .array(z.object({ productId: z.uuid().toLowerCase(), qty: z.int().min(1).max(1_000) }))
    .min(1)
    .max(500)
    .refine((items) => new Set(items.map((item) => item.productId)).size === items.length, {
      error: 'List each product once',
    }),
});
export type RestockRequest = z.infer<typeof restockRequestSchema>;
