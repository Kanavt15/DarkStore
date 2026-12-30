import { z } from 'zod';
import { walkSchema } from './picking';
import { ORDER_STATUSES } from './statuses';
import { storeLayoutSchema } from './store-layout';

export const storeRef = z.object({ id: z.uuid(), name: z.string() });

/** What orders go through between being paid and arriving, in this order. */
export const BOARD_STATUSES = ['PAID', 'PICKING', 'PACKED', 'OUT_FOR_DELIVERY'] as const;
const boardStatusSchema = z.enum(ORDER_STATUSES).extract(BOARD_STATUSES);
export type BoardStatus = z.infer<typeof boardStatusSchema>;

const boardOrderSchema = z.object({
  id: z.uuid(),
  status: boardStatusSchema,
  promisedAt: z.iso.datetime(),
  unitCount: z.int(),
  lineCount: z.int(),
  /** Lines a picker has given an answer for. */
  checkedCount: z.int(),
  /** Who is picking it, or did. */
  pickerName: z.string().nullable(),
  /** Placed by a rush hour demo and not by a person. */
  isSimulated: z.boolean(),
});
export type BoardOrder = z.infer<typeof boardOrderSchema>;

export const stockLevelSchema = z.object({
  productId: z.uuid(),
  name: z.string(),
  unit: z.string(),
  shelfCode: z.string(),
  onHand: z.int(),
  /** Held for orders that are not packed yet. */
  reserved: z.int(),
  /** Alert when no more than this many can still be sold. */
  threshold: z.int(),
  isLow: z.boolean(),
  /** Set when a picker did not find units that should be there, until somebody counts. */
  recountSince: z.iso.datetime().nullable(),
});
export type StockLevel = z.infer<typeof stockLevelSchema>;

const activeTripSchema = z.object({
  id: z.uuid(),
  pickerName: z.string(),
  orderIds: z.array(z.uuid()),
  lineCount: z.int(),
  checkedCount: z.int(),
  /** Null once every item is checked. */
  nextShelf: z.string().nullable(),
  /** Positions are worked out from this, so they are simulated. */
  walk: walkSchema,
});
export type ActiveTrip = z.infer<typeof activeTripSchema>;

/** Enough to fill the board and the floor, and over soon enough to watch it recover. */
export const RUSH_HOUR = { seconds: 120, orders: 40 };

/** A demo that sends in simulated orders until it ends. */
const rushHourSchema = z.object({
  endsAt: z.iso.datetime(),
  sentOrders: z.int(),
  plannedOrders: z.int(),
});
export type RushHour = z.infer<typeof rushHourSchema>;

/** Everything on the manager's main screen. */
export const managerOverviewSchema = z.object({
  store: storeRef,
  /** The most urgent ones first. Cut off when there are very many; the counts are not. */
  orders: z.array(boardOrderSchema),
  orderCounts: z.record(boardStatusSchema, z.int()),
  trips: z.array(activeTripSchema),
  /** Null unless one is running. */
  rushHour: rushHourSchema.nullable(),
  lowStock: z.array(stockLevelSchema),
  /** How many products have to be counted again. */
  recountCount: z.int(),
  /** Trips finished in the last 24 hours, with planned distances in metres. */
  walking: z.object({
    tripCount: z.int(),
    distance: z.int(),
    cartOrderDistance: z.int(),
    unbatchedDistance: z.int(),
  }),
});
export type ManagerOverview = z.infer<typeof managerOverviewSchema>;

export const stockListSchema = z.object({ store: storeRef, products: z.array(stockLevelSchema) });
export type StockList = z.infer<typeof stockListSchema>;

/** What somebody counted on a shelf. Units in pickers' bags are not part of it. */
export const stockCountSchema = z.object({
  productId: z.uuid().toLowerCase(),
  counted: z.int().min(0).max(10_000),
});
export type StockCount = z.infer<typeof stockCountSchema>;

export const stockCountResultSchema = stockListSchema.extend({
  /** Units promised to customers who have paid, beyond what is really there. */
  shortBy: z.int(),
});
export type StockCountResult = z.infer<typeof stockCountResultSchema>;

export const storePlanSchema = z.object({
  store: storeRef,
  layout: storeLayoutSchema,
  shelves: z.array(z.object({ code: z.string(), x: z.int(), y: z.int() })),
});
export type StorePlan = z.infer<typeof storePlanSchema>;
