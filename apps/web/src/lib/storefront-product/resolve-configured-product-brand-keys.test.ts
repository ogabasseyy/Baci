import { describe, expect, it } from 'vitest';
import { resolveConfiguredProductBrandKeys } from './resolve-configured-product-brand-keys';

describe('resolveConfiguredProductBrandKeys', () => {
  it('resolves explicit brand aliases and falls back to productName when brand matches merchant placeholder', () => {
    const merchantPlaceholder = resolveConfiguredProductBrandKeys(
      'smartphones',
      'Ogabassey',
      'iPhone 13 128GB',
      'Ogabassey'
    );
    expect(merchantPlaceholder.configuredProductBrands).toEqual(['apple']);
    expect(merchantPlaceholder.v2BrandKeys).toEqual(['apple']);

    const sonyPs5 = resolveConfiguredProductBrandKeys(
      'playstation-5',
      'Sony',
      'Sony PlayStation 5 Slim Console',
      'Ogabassey'
    );
    expect(sonyPs5.configuredProductBrands).toEqual(['playstation']);
    expect(sonyPs5.v2BrandKeys).toEqual(['sony', 'playstation']);
  });
});
it('infers a missing or generic brand and keeps explicit brands authoritative', () => {
  for (const brand of [undefined, null, '', 'generic']) {
    expect(
      resolveConfiguredProductBrandKeys('smartphones', brand, 'iPhone 13')
        .v2BrandKeys
    ).toEqual(['apple']);
  }
  expect(
    resolveConfiguredProductBrandKeys('smartphones', 'Samsung', 'iPhone 13')
      .v2BrandKeys
  ).toEqual(['samsung']);
  expect(
    resolveConfiguredProductBrandKeys('smartphones', null, '').v2BrandKeys
  ).toEqual([]);
});
