export const DELIVERY_FEE_PAISE = 2_500;
export const FREE_DELIVERY_FROM_PAISE = 19_900;

/** Prices always come from the database; the browser's numbers are never used. */
export function priceLines(lines: readonly { pricePaise: number; qty: number }[]) {
  const subtotalPaise = lines.reduce((total, line) => total + line.pricePaise * line.qty, 0);
  const isFree = subtotalPaise === 0 || subtotalPaise >= FREE_DELIVERY_FROM_PAISE;
  const deliveryFeePaise = isFree ? 0 : DELIVERY_FEE_PAISE;
  return { subtotalPaise, deliveryFeePaise, totalPaise: subtotalPaise + deliveryFeePaise };
}
