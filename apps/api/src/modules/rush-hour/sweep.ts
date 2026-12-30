import { movePickers } from './pickers';
import { sendShoppers, type RushHourDeps } from './shoppers';

/** One step of every rush hour that is going on, or still has orders to pick. */
export async function simulateRushHour(deps: RushHourDeps, now = Date.now()): Promise<number> {
  const placed = await sendShoppers(deps, now);
  return placed + (await movePickers(deps, now));
}
