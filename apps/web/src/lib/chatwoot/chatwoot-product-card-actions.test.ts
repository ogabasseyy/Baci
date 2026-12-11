import { expect, it } from 'vitest';
import { buildChatwootProductCardActions } from './chatwoot-product-card-actions';

const phone = {
  name: 'iPhone 13',
  slug: 'iphone-13',
  storeSlug: 'sample-store',
  productPath: '/sample-store/smartphones/iphone-13',
};

it('opens supported product options inline', () => {
  expect(buildChatwootProductCardActions(phone)).toEqual([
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
    buildChatwootProductCardActions({
      ...phone,
      productPath: '/another-store/smartphones/iphone-13',
    })
  ).toEqual([
    { type: 'postback', text: 'Options', payload: 'product:iphone-13' },
  ]);
});

it('opens the store-scoped product page for a storefront-only card', () => {
  expect(
    buildChatwootProductCardActions({ ...phone, storefrontOnly: true })
  ).toMatchObject([
    { payload: 'baci-storefront-product' },
    {
      type: 'link',
      text: 'Options',
      uri: `https://usebaci.com${phone.productPath}`,
    },
  ]);
});
