import { z } from 'zod';
import { storeLayoutSchema } from './store-layout';

const storeRef = z.object({ id: z.uuid(), name: z.string() });

export const managerOverviewSchema = z.object({
  store: storeRef,
  productCount: z.int(),
  shelfCount: z.int(),
  unitsOnHand: z.int(),
  lowStock: z.array(
    z.object({
      productId: z.uuid(),
      name: z.string(),
      unit: z.string(),
      shelfCode: z.string(),
      available: z.int(),
      threshold: z.int(),
    }),
  ),
});
export type ManagerOverview = z.infer<typeof managerOverviewSchema>;

export const pickerOverviewSchema = z.object({
  store: storeRef,
  aisles: z.array(z.object({ aisle: z.string(), shelves: z.int(), products: z.int() })),
});
export type PickerOverview = z.infer<typeof pickerOverviewSchema>;

export const storePlanSchema = z.object({
  store: storeRef,
  layout: storeLayoutSchema,
  shelves: z.array(z.object({ code: z.string(), x: z.int(), y: z.int() })),
});
export type StorePlan = z.infer<typeof storePlanSchema>;
