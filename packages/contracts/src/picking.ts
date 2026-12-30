import { z } from 'zod';
import { cellSchema } from './store-layout';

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

/** Orders on one trip go in separate bags, numbered from 1. A bag keeps its number. */
const baggedOrderSchema = z.object({ id: z.uuid(), bag: z.int() });
export type BaggedOrder = z.infer<typeof baggedOrderSchema>;

/**
 * The walk still ahead of a picker. Nothing tracks where people are: it begins at the
 * shelf they last gave an answer for, or at the packing station.
 */
export const walkSchema = z.object({
  /** Every cell up to the packing station, by way of all shelves still to visit. */
  path: z.array(cellSchema).min(1),
  /** Where in `path` the next shelf is, or its end if only packing is left. */
  nextStop: z.int(),
  /** When they set off. */
  since: z.iso.datetime(),
});
export type Walk = z.infer<typeof walkSchema>;

/** An ordinary walking pace, for everything that simulates walking. A cell is a metre. */
export const WALKING_CELLS_PER_SECOND = 1.4;

const pickTripSchema = z.object({
  id: z.uuid(),
  /** Orders still being picked. */
  orders: z.array(baggedOrderSchema.extend({ promisedAt: z.iso.datetime() })),
  /** How many orders the trip began with. */
  bagCount: z.int(),
  /** In the order to visit them. */
  items: z.array(pickItemSchema),
  walk: walkSchema,
  /** The planned walk in metres, and the same shelves in cart order. */
  distance: z.int().nullable(),
  cartOrderDistance: z.int().nullable(),
});
export type PickTrip = z.infer<typeof pickTripSchema>;

/** Everything the picker screen shows. Addresses and payments are left out on purpose. */
export const pickerWorkSchema = z.object({
  store: z.object({ id: z.uuid(), name: z.string() }),
  /** The trip in progress, if any. */
  pick: pickTripSchema.nullable(),
  /** Orders of the latest trip that were called off, so the picker can put their items back. */
  calledOff: z.array(baggedOrderSchema),
  /** Paid orders nobody has taken, oldest first. */
  waiting: z.array(waitingOrderSchema),
  /** The waiting orders to take next: the oldest, and any small ones that fit with it. */
  suggested: z.array(z.uuid()),
});
export type PickerWork = z.infer<typeof pickerWorkSchema>;

/** The orders to pick in one trip. */
export const startTripSchema = z.object({
  orderIds: z
    .array(z.uuid().toLowerCase())
    .min(1)
    .max(20)
    .refine((ids) => new Set(ids).size === ids.length, { error: 'Each order can be taken once' }),
});
export type StartTrip = z.infer<typeof startTripSchema>;

/** How many units of one item were found and how many were not. Must add up to the quantity. */
export const resolveItemSchema = z.object({
  pickedQty: z.int().min(0),
  missingQty: z.int().min(0),
});
export type ResolveItem = z.infer<typeof resolveItemSchema>;
