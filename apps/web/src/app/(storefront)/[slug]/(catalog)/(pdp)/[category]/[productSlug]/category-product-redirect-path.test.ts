import { describe, expect, it } from 'vitest';
import { getCategoryProductRedirectTargetPath } from './category-product-redirect-path';

const sampleProduct = {
  id: 'prod-1',
  name: 'Galaxy S24 Ultra',
  slug: 'galaxy-s24-ultra',
  category_slug: 'smartphones',
};

describe('getCategoryProductRedirectTargetPath', () => {
  it('prefixes path-based store slugs and omits the query separator when searchParams are absent', () => {
    expect(
      getCategoryProductRedirectTargetPath('ogabassey', sampleProduct)
    ).toBe('/ogabassey/smartphones/galaxy-s24-ultra');
  });

  it('omits the store prefix for custom-domain identifiers', () => {
    expect(
      getCategoryProductRedirectTargetPath('ogabassey.com', sampleProduct)
    ).toBe('/smartphones/galaxy-s24-ultra');
  });

  it('appends serialized search parameters while ignoring undefined entries', () => {
    expect(
      getCategoryProductRedirectTargetPath('ogabassey', sampleProduct, {
        storage: '512GB',
        color: undefined,
        condition: ['used', 'open_box'],
      })
    ).toBe(
      '/ogabassey/smartphones/galaxy-s24-ultra?storage=512GB&condition=used&condition=open_box'
    );
  });

  it('omits trailing query punctuation when all searchParams values are undefined', () => {
    expect(
      getCategoryProductRedirectTargetPath('ogabassey.com', sampleProduct, {
        storage: undefined,
      })
    ).toBe('/smartphones/galaxy-s24-ultra');
  });
});
