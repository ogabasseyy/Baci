import vm from 'node:vm';
import { describe, expect, it } from 'vitest';
import { buildHostBootstrapStateSnippet } from './host-bootstrap-state-snippet';
import { buildRouteEnrichmentMergeSnippet } from './route-enrichment-merge-snippet';
import { buildDeclaredRouteMatcherSnippet } from './route-matcher-snippet';

describe('preview-catalog dynamic search route parameters', () => {
  it('filters embedded preview catalog by keyword and custom search route parameters', () => {
    const ctx: Record<string, unknown> = {
      ASSETS_MAP: {},
      DECLARED_ROUTES: [
        { path: '/', view: 'home' },
        { path: '/collections/[type]', view: 'collection' },
        { path: '/search/[keyword]', view: 'search' },
        { path: '/find/[slug]', view: 'search' },
      ],
      URL,
      URLSearchParams,
      decodeURIComponent,
      encodeURIComponent,
      Number,
      Array,
      Object,
      Map,
      Set,
      String,
      Boolean,
      Math,
      Promise,
    };
    vm.runInNewContext(
      `${buildDeclaredRouteMatcherSnippet()}\n${buildHostBootstrapStateSnippet()}\n${buildRouteEnrichmentMergeSnippet()}\nglobalThis.resolveRoute = resolvePreviewRoutePayload;`,
      ctx
    );

    const resolveRoute = ctx.resolveRoute as (
      init: unknown,
      target: string,
      live: unknown,
      assets: Record<string, string>,
      cache: Map<string, unknown>
    ) => {
      status: string;
      value: { view: string; products: Array<{ slug: string }> };
    };

    const initialProps = {
      workerOrigin: null,
      publicDataRevision: '1:1',
      previewCatalog: {
        revision: '1:1',
        products: [
          {
            id: 'p1',
            slug: 'orbit-phone',
            name: 'Orbit Phone',
            brand: 'Orbit',
            categorySlug: 'phones',
            price: 850000,
            available: true,
            variants: [],
          },
          {
            id: 'p2',
            slug: 'orbit-buds',
            name: 'Orbit Buds',
            brand: 'AudioLab',
            categorySlug: 'audio',
            price: 120000,
            available: true,
            variants: [],
          },
        ],
      },
    };

    const byKeyword = resolveRoute(
      initialProps,
      '/search/phone',
      null,
      {},
      new Map()
    );
    expect(byKeyword.value.view).toBe('search');
    expect(byKeyword.value.products.map((p) => p.slug)).toEqual([
      'orbit-phone',
    ]);

    const byCustomParam = resolveRoute(
      initialProps,
      '/find/audiolab',
      null,
      {},
      new Map()
    );
    expect(byCustomParam.value.view).toBe('search');
    expect(byCustomParam.value.products.map((p) => p.slug)).toEqual([
      'orbit-buds',
    ]);

    const byCustomCollectionParam = resolveRoute(
      initialProps,
      '/collections/phones',
      null,
      {},
      new Map()
    );
    expect(byCustomCollectionParam.value.view).toBe('collection');
    expect(byCustomCollectionParam.value.products.map((p) => p.slug)).toEqual([
      'orbit-phone',
    ]);

    const missingCollectionWithBrand = resolveRoute(
      initialProps,
      '/collections/laptops?brand=Orbit',
      null,
      {},
      new Map()
    );
    expect(missingCollectionWithBrand.value.view).toBe('not_found');
  });
});
