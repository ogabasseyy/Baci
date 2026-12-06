import { expect, it } from 'vitest';
import { resolveChatwootProductDestination } from './resolve-chatwoot-product-destination';

const storeSlug = 'sample-store';

it.each([
  '/other-store/smartphones/iphone-13',
  '/smartphones/iphone-13',
  '/sample-store/iphone-13',
  '/sample-store/smartphones/apple/iphone-13?arm=pilot',
  '//unexpected.example/iphone-13',
  '/sample-store/smartphones/../iphone-13',
  '/sample-store/smartphones/iphone-13?preview=unrecognized',
])('refuses a public fallback for an unverified route: %s', (productPath) => {
  expect(
    resolveChatwootProductDestination({ storeSlug, productPath })
      ?.publicOptionsUrl ?? null
  ).toBeNull();
});

it('preserves a valid path when the store slug differs in case', () => {
  const productPath = '/Sample-Store/smartphones/iphone-13?arm=pilot';
  expect(
    resolveChatwootProductDestination({ storeSlug, productPath })
      ?.publicOptionsUrl ?? null
  ).toBe(`https://usebaci.com${productPath}`);
});
