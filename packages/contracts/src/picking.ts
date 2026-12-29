import { z } from 'zod';

const waitingOrderSchema = z.object({
  id: z.uuid(),
  lineCount: z.int(),
  unitCount: z.int(),
  promisedAt: z.iso.datetime(),
});
export type WaitingOrder = z.infer<typeof waitingOrderSchema>;

const pickItemSchema = z.object({
  id: z.uuid(),
  orderId: z.uuid(),
  name: z.string(),
  unit: z.string(),
  shelfCode: z.string(),
  qty: z.int(),
  pickedQty: z.int(),
  missingQty: z.int(),
  /** The picker has said how many were found, so nothing is left to decide. */
  isResolved: z.boolean(),
});
export type PickItem = z.infer<typeof pickItemSchema>;

const pickTripSchema = z.object({
  id: z.uuid(),
  orders: z.array(z.object({ id: z.uuid(), promisedAt: z.iso.datetime() })),
  /** In the order they should be visited. */
  items: z.array(pickItemSchema),
});
export type PickTrip = z.infer<typeof pickTripSchema>;

/** Everything the picker screen shows. Addresses and payments are left out on purpose. */
export const pickerWorkSchema = z.object({
  store: z.object({ id: z.uuid(), name: z.string() }),
  /** The trip in progress, if any. */
  pick: pickTripSchema.nullable(),
  /** Set when the last trip was called off, so the picker knows to put its items back. */
  cancelledOrderIds: z.array(z.uuid()),
  /** Paid orders nobody has taken, oldest first. */
  waiting: z.array(waitingOrderSchema),
});
export type PickerWork = z.infer<typeof pickerWorkSchema>;

/** How many units of one item were found and how many were not. Must add up to the quantity. */
export const resolveItemSchema = z.object({
  pickedQty: z.int().min(0),
  missingQty: z.int().min(0),
});
export type ResolveItem = z.infer<typeof resolveItemSchema>;
