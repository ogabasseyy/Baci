import vm from 'node:vm';
import { describe, expect, it } from 'vitest';
import { buildProductCanonicalPathSnippet } from './product-canonical-path-snippet';

function buildResolver(routes: { path: string; view: string }[]) {
  const ctx: Record<string, unknown> = {
    DECLARED_ROUTES: routes,
    encodeURIComponent,
    decodeURIComponent,
    Array,
    Object,
    Math,
    Set,
    String,
  };
  vm.runInNewContext(
    `${buildProductCanonicalPathSnippet()}\nglobalThis.resolve = resolveProductCanonicalPath;`,
    ctx
  );
  return ctx.resolve as (p: Record<string, unknown>) => string | undefined;
}

describe('product-canonical-path-snippet', () => {
  it('builds /:category/:productSlug paths and omits :sku paths when variant SKUs are ambiguous', () => {
    const resolveCat = buildResolver([
      { path: '/:category/:productSlug', view: 'product' },
    ]);
    expect(resolveCat({ slug: 'iphone-16', categorySlug: 'smartphones' })).toBe(
      '/smartphones/iphone-16'
    );

    const resolveSku = buildResolver([
      { path: '/products/:sku', view: 'product' },
    ]);
    expect(
      resolveSku({
        slug: 'iphone-16',
        variants: [
          { id: 'v1', sku: 'SKU-1' },
          { id: 'v2', sku: 'SKU-2' },
        ],
      })
    ).toBeUndefined();
    expect(
      resolveSku({
        slug: 'iphone-16',
        variants: [{ id: 'v1', sku: 'SKU-ONLY' }],
      })
    ).toBe('/products/SKU-ONLY');
  });

  it('rejects stale editorial, undeclared, or mismatched upstream canonicalPath values and derives the declared product route instead', () => {
    const resolve = buildResolver([
      { path: '/pages/story', view: 'editorial' },
      { path: '/:category/:productSlug', view: 'product' },
    ]);

    // Stale editorial route (even if product slug happens to equal 'story') must NOT be returned as product canonicalPath
    expect(
      resolve({
        id: 'p1',
        slug: 'story',
        categorySlug: 'smartphones',
        canonicalPath: '/pages/story',
      })
    ).toBe('/smartphones/story');

    // Wrong product slug or wrong category on upstream canonicalPath falls back to derived product path
    expect(
      resolve({
        id: 'p1',
        slug: 'iphone-16',
        categorySlug: 'smartphones',
        canonicalPath: '/smartphones/other-device',
      })
    ).toBe('/smartphones/iphone-16');
    expect(
      resolve({
        id: 'p1',
        slug: 'iphone-16',
        categorySlug: 'smartphones',
        canonicalPath: '/laptops/iphone-16',
      })
    ).toBe('/smartphones/iphone-16');

    // Valid upstream canonicalPath when required qualifiers exist on the product is preserved
    expect(
      resolve({
        id: 'p1',
        slug: 'iphone-16',
        categorySlug: 'smartphones',
        canonicalPath: '/smartphones/iphone-16',
      })
    ).toBe('/smartphones/iphone-16');

    // Missing required qualifier (e.g. brand or categorySlug omitted) invalidates upstream canonicalPath
    const resolveWithBrandFallback = buildResolver([
      { path: '/brands/:brand/:slug', view: 'product' },
      { path: '/products/:slug', view: 'product' },
    ]);
    expect(
      resolveWithBrandFallback({
        id: 'p1',
        slug: 'iphone-16',
        canonicalPath: '/brands/Apple/iphone-16',
      })
    ).toBe('/products/iphone-16');
  });

  it('omits or falls past identifiers requiring percent-encoding so generated canonical paths always satisfy framed bridge navigation', () => {
    const resolveSkuOnly = buildResolver([
      { path: '/products/:sku', view: 'product' },
    ]);
    expect(
      resolveSkuOnly({
        slug: 'iphone-16',
        sku: 'ABC 123',
      })
    ).toBeUndefined();
    expect(
      resolveSkuOnly({
        slug: 'iphone-16',
        sku: 'ABC 123',
        canonicalPath: '/products/ABC%20123',
      })
    ).toBeUndefined();

    const resolveSkuThenSlug = buildResolver([
      { path: '/items/:sku', view: 'product' },
      { path: '/products/:slug', view: 'product' },
    ]);
    expect(
      resolveSkuThenSlug({
        slug: 'iphone-16',
        sku: 'ABC 123',
      })
    ).toBe('/products/iphone-16');
  });
});
