/** Averages do not add up exactly in floating point, and 5.0000001 must not become 6. */
const ROUNDING = 1e-6;

/**
 * How much of a product to bring in, given what it is expected to sell in each coming
 * hour. The aim is to still be above the alert level at the end, so a product that is
 * running low already always gets a suggestion.
 */
export function suggestRestock(
  stock: { available: number; threshold: number },
  hourlyUnits: readonly number[],
): {
  expectedUnits: number;
  suggestedUnits: number;
  /** Hours until the shelf is empty, or null if it lasts. */
  emptyInHours: number | null;
} {
  const { available, threshold } = stock;
  let expectedUnits = 0;
  let emptyInHours = available <= 0 ? 0 : null;
  hourlyUnits.forEach((units, hour) => {
    // Runs out part of the way through the hour that needs more than is left.
    const left = available - expectedUnits;
    if (emptyInHours === null && left - units <= ROUNDING) {
      emptyInHours = hour + (units > 0 ? Math.min(1, left / units) : 0);
    }
    expectedUnits += units;
  });
  const wholeUnits = Math.ceil(expectedUnits - ROUNDING);
  const suggestedUnits = Math.max(0, wholeUnits + threshold + 1 - available);
  return { expectedUnits, suggestedUnits, emptyInHours };
}
