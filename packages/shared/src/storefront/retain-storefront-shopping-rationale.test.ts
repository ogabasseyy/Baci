import { expect, it } from 'vitest';
import { retainStorefrontShoppingRationale } from './retain-storefront-shopping-rationale';

it('retains the reason while omitting stock and redacting quoted prices', () => {
  expect(
    retainStorefrontShoppingRationale(
      'Out of stock at ₦450,000.\n\nChoose the 128 GB model for its camera. It was quoted at 500,000 NGN or USD 400.'
    )
  ).toBe(
    'Choose the 128 GB model for its camera. It was quoted at the previous price or the previous price.'
  );
});

it('returns an empty rationale when it only has live stock claims', () => {
  expect(retainStorefrontShoppingRationale('In stock at 275000 naira.')).toBe(
    ''
  );
});
