import { describe, expect, it } from 'vitest';
import type { ExperienceFrameLaunch } from './experience-frame-types';
import { buildPreviewDestination } from './experience-preview-destination';

describe('experience-preview-destination', () => {
  it('reuses collection launch handles, selects candidate-owned variants, and rejects shadowed fallback routes', () => {
    const routes: ExperienceFrameLaunch['routes'] = [
      { path: '/collections/:handle', view: 'collection' },
      { path: '/products/:slug/:variantId', view: 'product' },
      { path: '/device', view: 'editorial' },
      { path: '/:slug', view: 'product' },
    ];
    const products = [
      {
        id: 'p-galaxy',
        slug: 'galaxy-s25',
        name: 'Galaxy S25',
        price: 1200000,
        currency: 'NGN',
        image: null,
        canonicalPath: '/products/galaxy-s25/var-galaxy',
        variants: [{ id: 'var-galaxy', label: '256GB', available: true }],
      },
    ];
    const initialRoute = {
      epoch: 1,
      routeId: 'collection',
      canonicalPath: '/collections/smartphones',
      params: { handle: 'smartphones' },
      publicDataRevision: 'r1',
    };

    expect(
      buildPreviewDestination(routes, routes[0], products, initialRoute)
    ).toBe('/collections/smartphones');
    expect(
      buildPreviewDestination(routes, routes[1], products, {
        ...initialRoute,
        routeId: 'product',
        canonicalPath: '/products/iphone-16/var-iphone',
        params: { slug: 'iphone-16', variantId: 'var-iphone' },
      })
    ).toBe('/products/galaxy-s25/var-galaxy');

    // Without catalog products, /:slug demo fallback '/device' is shadowed by static editorial '/device' and returns null
    expect(buildPreviewDestination(routes, routes[3])).toBeNull();
  });
});
