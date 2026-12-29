import { productQuerySchema, type ProductPage } from '@darkstore/contracts';
import { categories, inventory, products, type Database } from '@darkstore/db';
import { and, asc, desc, eq, sql } from 'drizzle-orm';
import type { Route } from '../../platform/routes';
import { customerStoreId, publicProduct } from './store';

export const PAGE_SIZE = 40;

export function catalogRoutes({ db }: { db: Database }): Route[] {
  return [
    {
      method: 'get',
      path: '/api/catalog/categories',
      access: 'public',
      handler: async (_req, res) => {
        const rows = await db
          .select({ name: categories.name, slug: categories.slug })
          .from(categories)
          .orderBy(asc(categories.sortOrder));
        res.json({ categories: rows });
      },
    },
    {
      method: 'get',
      path: '/api/catalog/products',
      access: 'public',
      handler: async (req, res) => {
        const { category, q, page } = productQuerySchema.parse(req.query);
        const storeId = await customerStoreId(db);

        // Matches part of a name exactly, or a whole word with small typing mistakes.
        const similarity = sql`word_similarity(${q ?? ''}::text, ${products.name})`;
        const contains = `%${(q ?? '').replace(/[\\%_]/g, '\\$&')}%`;
        const search = sql`(${products.name} ILIKE ${contains} OR ${q ?? ''}::text <% ${products.name})`;

        const rows = await db
          .select(publicProduct)
          .from(products)
          .innerJoin(inventory, eq(inventory.productId, products.id))
          .innerJoin(categories, eq(categories.id, products.categoryId))
          .where(
            and(
              eq(inventory.storeId, storeId),
              eq(products.isActive, true),
              category ? eq(categories.slug, category) : undefined,
              q ? search : undefined,
            ),
          )
          .orderBy(...(q ? [desc(similarity)] : [asc(categories.sortOrder)]), asc(products.sku))
          .limit(PAGE_SIZE + 1)
          .offset((page - 1) * PAGE_SIZE);

        const body: ProductPage = {
          products: rows.slice(0, PAGE_SIZE),
          nextPage: rows.length > PAGE_SIZE ? page + 1 : null,
        };
        res.json(body);
      },
    },
  ];
}
