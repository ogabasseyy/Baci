import { expect, it } from 'vitest';
import { buildChatwootProductCardActions } from './chatwoot-product-card-actions';

const phone = {
  name: 'iPhone 13',
  slug: 'iphone-13',
  storeSlug: 'sample-store',
  productPath: '/sample-store/smartphones/iphone-13',
};

it('opens supported product options inline', () => {
  expect(buildChatwootProductCardActions(phone, null)).toEqual([
    {
      type: 'link',
      text: 'View product',
      uri: phone.productPath,
      payload: 'baci-storefront-product',
    },
    { type: 'postback', text: 'Options', payload: 'product:iphone-13' },
  ]);
});

it('preserves the inline Options action without publishing an unverified product path', () => {
  expect(
    buildChatwootProductCardActions(
      { ...phone, productPath: '/another-store/smartphones/iphone-13' },
      'https://store.example.test'
    )
  ).toEqual([
    { type: 'postback', text: 'Options', payload: 'product:iphone-13' },
  ]);
});

it.each([
  [
    'https://store.example.test',
    'https://store.example.test/smartphones/iphone-13',
  ],
  [
    'https://sample-store.usebaci.com',
    'https://sample-store.usebaci.com/smartphones/iphone-13',
  ],
  [
    'https://usebaci.com',
    'https://usebaci.com/sample-store/smartphones/iphone-13',
  ],
  [
    'https://www.usebaci.com',
    'https://www.usebaci.com/sample-store/smartphones/iphone-13',
  ],
  [null, 'https://usebaci.com/sample-store/smartphones/iphone-13'],
  [
    'https://store.example.test/unexpected-path',
    'https://usebaci.com/sample-store/smartphones/iphone-13',
  ],
])('opens the product page for a storefront-only card using %s', (origin, uri) => {
  expect(
    buildChatwootProductCardActions({ ...phone, storefrontOnly: true }, origin)
  ).toMatchObject([
    { payload: 'baci-storefront-product' },
    { type: 'link', text: 'Options', uri },
  ]);
});
