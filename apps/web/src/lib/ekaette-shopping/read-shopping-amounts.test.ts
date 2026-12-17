import { expect, it } from 'vitest';
import { readShoppingAmounts } from './read-shopping-amounts';

it.each([
  'USD 300k',
  '300k USD',
  '4K video at 60fps',
  'iPhone 11 256GB',
  '16GB, 5000mAh',
  '₦300k in dollars',
])('does not turn a specification or foreign amount into a naira budget: %s', (text) => {
  expect(readShoppingAmounts(text, 'NGN').size).toBe(0);
});
it('keeps separate money values distinct and scoped to the storefront currency', () => {
  expect([...readShoppingAmounts('300k or ₦450,000', 'NGN')]).toEqual([
    300000, 450000,
  ]);
  expect(readShoppingAmounts('₦450,000', 'USD').size).toBe(0);
});
it.each([
  ['USD 750', 'USD', 750],
  ['EUR 1,250', 'EUR', 1250],
  ['790 GHS.', 'GHS', 790],
  ['USD 790', 'GHS', undefined],
  ['256GB', 'USD', undefined],
  ['£600', 'USD', undefined],
])('validates an explicit amount %s for %s', (text, currency, expected) => {
  expect([...readShoppingAmounts(String(text), String(currency))]).toEqual(
    expected ? [expected] : []
  );
});
