import { randomUUID } from 'node:crypto';
import { users, type Transaction } from '@darkstore/db';
import { hashPassword } from '@darkstore/db/passwords';
import { and, asc, eq } from 'drizzle-orm';

const PICKER_NAMES = ['Robin', 'Kiran', 'Noor', 'Alex'];
const SHOPPER_COUNT = 12;

/**
 * Creates the simulated customers and pickers of a store, unless they exist. Nobody can
 * sign in as one: their password is random and never shown.
 */
export async function createSimulatedPeople(tx: Transaction, storeId: string): Promise<void> {
  const passwordHash = await hashPassword(randomUUID());
  // The .invalid domain can never belong to anyone.
  const email = (name: string) => `${name}.${storeId}@simulated.invalid`;
  await tx
    .insert(users)
    .values([
      ...PICKER_NAMES.map((name) => ({
        email: email(name.toLowerCase()),
        name: `${name} (simulated)`,
        role: 'PICKER' as const,
        storeId,
        passwordHash,
        isSimulated: true,
      })),
      ...Array.from({ length: SHOPPER_COUNT }, (_, index) => ({
        email: email(`shopper-${index + 1}`),
        name: `Shopper ${index + 1} (simulated)`,
        role: 'CUSTOMER' as const,
        // Customers belong to no store, but these are only ever used for this one.
        storeId,
        passwordHash,
        isSimulated: true,
      })),
    ])
    .onConflictDoNothing({ target: users.email });
}

export const simulatedPeople = (role: 'PICKER' | 'CUSTOMER', storeId: string) =>
  and(eq(users.isSimulated, true), eq(users.role, role), eq(users.storeId, storeId));

export const byAge = [asc(users.createdAt), asc(users.email)];
