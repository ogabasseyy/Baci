import { expect, it } from 'vitest';
import { priceGuideRange } from './price-guide-range';
import type { Listing } from './price-guide-rows';

function row(price: number): Listing {
  return {
    id: String(price),
    slug: 'phone',
    name: 'Phone',
    category_slug: 'smartphones',
    condition: 'New',
    availability: 'InStock',
    price,
  };
}
it('collapses single and visually identical prices', () => {
  expect(priceGuideRange([row(1000)])).toBe('₦1,000');
  expect(priceGuideRange([row(1000), row(1000.2)])).toBe('₦1,000');
});
it('formats both ends of a sorted list', () => {
  expect(priceGuideRange([row(1000), row(2000), row(3000)])).toBe(
    '₦1,000 to ₦3,000'
  );
});
