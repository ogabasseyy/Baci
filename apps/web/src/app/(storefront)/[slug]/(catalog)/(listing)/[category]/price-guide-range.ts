import { money } from './price-guide-money';
import type { Listing } from './price-guide-rows';
export function priceGuideRange(rows: Listing[]) {
  const low = money(rows[0].price);
  const high = money(rows[rows.length - 1].price);
  return low === high ? low : `${low} to ${high}`;
}
