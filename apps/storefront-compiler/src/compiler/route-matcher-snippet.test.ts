import vm from 'node:vm';
import { describe, expect, it } from 'vitest';
import { buildDeclaredRouteMatcherSnippet } from './route-matcher-snippet';

describe('route-matcher-snippet', () => {
  it('ranks static routes ahead of dynamic routes, rejects /_baci and repeated/trailing slashes, and flags malformed percent-encoding', () => {
    const ctx: {
      match?: (
        p: string
      ) => { view: string; params: Record<string, string> } | null;
      [key: string]: unknown;
    } = {
      DECLARED_ROUTES: [
        { path: '/', view: 'home' },
        { path: '/:category', view: 'collection' },
        { path: '/search', view: 'search' },
        { path: '/products/[handle]', view: 'product' },
        { path: '/noncanonical//route', view: 'editorial' },
      ],
      decodeURIComponent,
      Array,
      Object,
      Math,
    };
    vm.runInNewContext(
      `${buildDeclaredRouteMatcherSnippet()}\nglobalThis.match = matchDeclaredRoute;`,
      ctx
    );
    if (typeof ctx.match !== 'function') {
      throw new Error('Expected matchDeclaredRoute');
    }
    const match = ctx.match;

    expect(match('/')?.view).toBe('home');
    expect(match('/search')?.view).toBe('search');
    expect(match('/smartphones')).toEqual({
      view: 'collection',
      params: { category: 'smartphones' },
    });
    expect(match('/products/iphone-16')).toEqual({
      view: 'product',
      params: { handle: 'iphone-16' },
    });
    expect(match('//')).toBeNull();
    expect(match('/products//iphone-16')).toBeNull();
    expect(match('/products/iphone-16/')).toBeNull();
    expect(match('/search/')).toBeNull();
    expect(match('/noncanonical/route')).toBeNull();
    expect(match('/_baci/catalog')).toBeNull();
    expect(match('/%5Fbaci/catalog')).toBeNull();
    expect(match('/products/%FF')?.view).toBe('bad_request');
    expect(match('/products/foo%2Fbar')?.view).toBe('bad_request');
    expect(match('/products/foo%5Cbar')?.view).toBe('bad_request');
    expect(match('/products/foo%00bar')?.view).toBe('bad_request');
    expect(match('/products/%2F')?.view).toBe('bad_request');
  });
});
