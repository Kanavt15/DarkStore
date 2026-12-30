import { stores, type Database } from '@darkstore/db';
import { eq } from 'drizzle-orm';
import { HttpError } from '../../platform/errors';

export async function requireStore(db: Database, storeId: string) {
  const [store] = await db
    .select({ id: stores.id, name: stores.name })
    .from(stores)
    .where(eq(stores.id, storeId));
  if (!store) throw new HttpError(404, 'STORE_NOT_FOUND', 'Your store no longer exists');
  return store;
}
