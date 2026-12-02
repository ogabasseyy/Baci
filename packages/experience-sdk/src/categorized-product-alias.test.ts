import { describe, expect, it } from 'vitest';
import { matchCategorizedStorefrontProductAlias } from './categorized-product-alias';
import { matchStorefrontRoute } from './storefront-router';

describe('categorized-product-alias', () => {
  const routes = [
    { path: '/', view: 'home' as const },
    { path: '/products/[handle]', view: 'product' as const },
  ];

  it('matches 2-segment categorized product aliases when /products/[handle] is declared and rejects reserved or mismatched slugs', () => {
    expect(matchStorefrontRoute('/phones/orbit-phone', routes)).toBeNull();
    expect(
      matchCategorizedStorefrontProductAlias(
        '/phones/orbit-phone',
        routes,
        'orbit-phone'
      )
    ).toEqual({
      view: 'product',
      params: { categorySlug: 'phones', handle: 'orbit-phone' },
    });

    expect(
      matchCategorizedStorefrontProductAlias('/blog/orbit-phone', routes)
    ).toBeNull();
    expect(
      matchCategorizedStorefrontProductAlias('/phones/compare', routes)
    ).toBeNull();
    expect(
      matchCategorizedStorefrontProductAlias(
        '/phones/orbit-phone',
        routes,
        'other-slug'
      )
    ).toBeNull();
  });
});
