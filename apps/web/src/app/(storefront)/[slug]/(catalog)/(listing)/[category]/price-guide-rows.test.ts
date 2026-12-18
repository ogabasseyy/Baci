import { expect, it } from 'vitest';
import { type Listing, priceGuideRows } from './price-guide-rows';

const phone: Listing = {
  id: 'a',
  slug: 'phone',
  name: 'Phone',
  category_slug: 'smartphones',
  condition: 'New',
  availability: 'InStock',
  price: 1000,
};
it('rejects malformed, unavailable, and nonpositive listings before deduplication', () => {
  for (const override of [
    { name: '  ' },
    { slug: '' },
    { availability: 'OutOfStock' as const },
    { price: 0 },
    { price: -1 },
    { price: Number.POSITIVE_INFINITY },
    { price: Number.NaN },
  ]) {
    expect(priceGuideRows([{ ...phone, ...override }, phone])).toEqual([phone]);
  }
  expect(priceGuideRows([])).toEqual([]);
});
it('keeps the first valid price per ID and sorts a copy', () => {
  const cheaper = { ...phone, id: 'b', price: 900 };
  const rows = [phone, cheaper, { ...phone, price: 1 }];
  expect(priceGuideRows(rows)).toEqual([cheaper, phone]);
  expect(rows[0]).toBe(phone);
});
