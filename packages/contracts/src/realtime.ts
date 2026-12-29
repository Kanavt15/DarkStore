import { z } from 'zod';
import { ORDER_STATUSES } from './statuses';

/** Under /api, so the web server forwards it to the API like every other request. */
export const SOCKET_PATH = '/api/socket';

export const orderChangedSchema = z.object({
  orderId: z.uuid(),
  version: z.int(),
  status: z.enum(ORDER_STATUSES),
});
export type OrderChanged = z.infer<typeof orderChangedSchema>;

/**
 * Messages say that something changed; the data itself always comes from the API.
 * A lost or repeated message therefore cannot leave a wrong value on screen.
 */
export interface ServerToClientEvents {
  /** To the customer who placed the order and the managers of its store. */
  'order.changed': (message: OrderChanged) => void;
  /** To the pickers of a store. Carries no order data, because pickers may not see it. */
  'queue.changed': () => void;
  /** To the managers of a store: a picker checked an item, so the floor looks different. */
  'floor.changed': () => void;
  /** Messages may have been missed, so everything on screen should be fetched again. */
  resync: () => void;
}

/** Clients cannot ask for anything over the socket; the server decides what they hear. */
export type ClientToServerEvents = Record<string, never>;
