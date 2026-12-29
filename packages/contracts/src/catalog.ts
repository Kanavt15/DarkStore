import { z } from 'zod';

export const MAX_QTY_PER_ITEM = 20;

export const categorySchema = z.object({ name: z.string(), slug: z.string() });
export type Category = z.infer<typeof categorySchema>;
export const categoryListSchema = z.object({ categories: z.array(categorySchema) });

export const productQuerySchema = z.object({
  category: z.string().max(60).optional(),
  q: z.string().trim().max(60).optional(),
  page: z.coerce.number().int().min(1).max(1000).default(1),
});

export const productSchema = z.object({
  id: z.uuid(),
  name: z.string(),
  unit: z.string(),
  pricePaise: z.int(),
  /** The most one customer can buy now. 0 means out of stock. Exact stock is not public. */
  maxQty: z.int(),
});
export type Product = z.infer<typeof productSchema>;

export const productPageSchema = z.object({
  products: z.array(productSchema),
  nextPage: z.int().nullable(),
});
export type ProductPage = z.infer<typeof productPageSchema>;
