import { z } from 'zod';
import { MAX_QTY_PER_ITEM, productSchema } from './catalog';

export const setCartItemSchema = z.object({
  /** The new quantity, not a change to it, so repeating the request is harmless. 0 removes. */
  qty: z.int().min(0).max(MAX_QTY_PER_ITEM),
});

export const cartSchema = z.object({
  lines: z.array(
    productSchema.extend({
      qty: z.int(),
      lineTotalPaise: z.int(),
    }),
  ),
  subtotalPaise: z.int(),
  deliveryFeePaise: z.int(),
  totalPaise: z.int(),
  freeDeliveryFromPaise: z.int(),
});
export type Cart = z.infer<typeof cartSchema>;
