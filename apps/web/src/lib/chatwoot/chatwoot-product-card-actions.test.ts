import { expect, it } from 'vitest';
import {
  buildChatwootProductCardActions,
  getPublicProductOptionsUrl,
} from './chatwoot-product-card-actions';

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

it.each([
  ['https://store.example.test', 'https://store.example.test'],
  [null, 'https://usebaci.com'],
])('opens the product page for a storefront-only card using %s', (origin, expected) => {
  expect(
    buildChatwootProductCardActions({ ...phone, storefrontOnly: true }, origin)
  ).toMatchObject([
    { payload: 'baci-storefront-product' },
    { type: 'link', text: 'Options', uri: `${expected}${phone.productPath}` },
  ]);
});

it.each([
  '/other-store/smartphones/iphone-13',
  '/smartphones/iphone-13',
  '/sample-store/iphone-13',
  '//unexpected.example/iphone-13',
  '/sample-store/smartphones/../iphone-13',
  '/sample-store/smartphones/iphone-13?preview=unrecognized',
])('refuses a public fallback for an unverified route: %s', (productPath) => {
  expect(getPublicProductOptionsUrl({ ...phone, productPath })).toBeNull();
});

it('preserves a valid path when the store slug differs in case', () => {
  const productPath = '/Sample-Store/smartphones/iphone-13?arm=pilot';
  expect(getPublicProductOptionsUrl({ ...phone, productPath })).toBe(
    `https://usebaci.com${productPath}`
  );
});
