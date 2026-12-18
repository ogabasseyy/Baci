import { describe, expect, it } from 'vitest';
import { matchPreviewRoute } from './experience-preview-route-matcher';

describe('experience-preview-route-matcher', () => {
  it('ranks static segments ahead of dynamic routes and extracts parameters', () => {
    const routes = [
      { path: '/:slug', view: 'product' as const },
      { path: '/device', view: 'editorial' as const },
      { path: '/products/:category/:slug', view: 'product' as const },
    ];
    expect(matchPreviewRoute(routes, '/device')).toEqual({
      path: '/device',
      view: 'editorial',
      params: {},
    });
    expect(matchPreviewRoute(routes, '/products/phones/iphone-16')).toEqual({
      path: '/products/:category/:slug',
      view: 'product',
      params: { category: 'phones', slug: 'iphone-16' },
    });
  });
});
