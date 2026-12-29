import { setCartItemSchema, type Cart } from '@darkstore/contracts';
import { cartItems, inventory, products, type Database, type Queryable } from '@darkstore/db';
import { and, asc, eq } from 'drizzle-orm';
import { HttpError } from '../../platform/errors';
import { currentUser, uuidParam, type Route } from '../../platform/routes';
import { customerStoreId, publicProduct } from '../catalog/store';
import { FREE_DELIVERY_FROM_PAISE, priceLines } from '../checkout/pricing';

export async function readCart(db: Queryable, userId: string): Promise<Cart> {
  const storeId = await customerStoreId(db);
  const rows = await db
    .select({ ...publicProduct, qty: cartItems.qty })
    .from(cartItems)
    .innerJoin(products, eq(products.id, cartItems.productId))
    .innerJoin(inventory, and(eq(inventory.productId, products.id), eq(inventory.storeId, storeId)))
    .where(eq(cartItems.userId, userId))
    .orderBy(asc(cartItems.addedAt), asc(products.sku));
  return {
    lines: rows.map((row) => ({ ...row, lineTotalPaise: row.pricePaise * row.qty })),
    ...priceLines(rows),
    freeDeliveryFromPaise: FREE_DELIVERY_FROM_PAISE,
  };
}

export function cartRoutes({ db }: { db: Database }): Route[] {
  return [
    {
      method: 'get',
      path: '/api/cart',
      access: ['CUSTOMER'],
      handler: async (req, res) => {
        res.json(await readCart(db, currentUser(req).id));
      },
    },
    {
      method: 'put',
      path: '/api/cart/items/:productId',
      access: ['CUSTOMER'],
      handler: async (req, res) => {
        const userId = currentUser(req).id;
        const productId = uuidParam(req, 'productId');
        const { qty } = setCartItemSchema.parse(req.body);

        if (qty === 0) {
          await db
            .delete(cartItems)
            .where(and(eq(cartItems.userId, userId), eq(cartItems.productId, productId)));
        } else {
          const [product] = await db
            .select({ id: products.id })
            .from(products)
            .where(and(eq(products.id, productId), eq(products.isActive, true)));
          if (!product) throw new HttpError(404, 'PRODUCT_NOT_FOUND', 'That product is not sold');
          // Stock is not checked here: it is only certain once checkout reserves it.
          await db
            .insert(cartItems)
            .values({ userId, productId, qty })
            .onConflictDoUpdate({
              target: [cartItems.userId, cartItems.productId],
              set: { qty },
            });
        }
        res.json(await readCart(db, userId));
      },
    },
  ];
}
