import { describe, expect, it } from 'vitest';
import {
  matchStorefrontRoute,
  type StorefrontRouteDeclaration,
} from './storefront-router';

describe('matchStorefrontRoute', () => {
  it('breaks equal-static-count ties by preferring earlier static segment position (matching compiler precedence)', () => {
    const routes: StorefrontRouteDeclaration[] = [
      { path: '/:category/special', view: 'collection' },
      { path: '/products/:slug', view: 'product' },
    ];

    // Both have staticCount=1, but /products/:slug has static segment at index 0 -> wins!
    expect(matchStorefrontRoute('/products/special', routes)).toEqual({
      view: 'product',
      params: { slug: 'special' },
    });
    expect(matchStorefrontRoute('/phones/special', routes)).toEqual({
      view: 'collection',
      params: { category: 'phones' },
    });

    // Percent-encoded static segment (/search vs /:category on /%73earch) matches compiler raw-segment semantics
    expect(
      matchStorefrontRoute('/%73earch', [
        { path: '/search', view: 'search' },
        { path: '/:category', view: 'collection' },
      ])
    ).toEqual({
      view: 'collection',
      params: { category: 'search' },
    });
  });

  it('rejects malformed pathnames, encoded slashes, control chars, and /_baci paths', () => {
    const routes: StorefrontRouteDeclaration[] = [
      { path: '/', view: 'home' },
      { path: '/[category]', view: 'collection' },
    ];
    expect(matchStorefrontRoute('/', routes)).toEqual({
      view: 'home',
      params: {},
    });
    expect(matchStorefrontRoute('//evil.com', routes)).toBeNull();
    expect(matchStorefrontRoute('/phones//iphone', routes)).toBeNull();
    expect(matchStorefrontRoute('/phones%2Fiphone', routes)).toBeNull();
    expect(matchStorefrontRoute('/phones\\iphone', routes)).toBeNull();
    expect(matchStorefrontRoute('/_baci', routes)).toBeNull();
    expect(matchStorefrontRoute('/%5Fbaci/catalog', routes)).toBeNull();
    expect(matchStorefrontRoute('/%E0%A4%A', routes)).toBeNull();
  });
});
