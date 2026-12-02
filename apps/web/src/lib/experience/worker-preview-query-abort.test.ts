// @vitest-environment node
import type { PublicBootstrap } from '@baci/shared/experience';
import { describe, expect, it } from 'vitest';
import {
  boundWorkerCatalogProductPayload,
  boundWorkerCatalogSearchPayload,
} from './bound-worker-catalog-payload';
import { createBootstrapEdgeCatalogClient } from './worker-preview-catalog-client';
import { seedBootstrapProductsMap } from './worker-preview-query-abort';

describe('bootstrap variant requirement preservation and correlatable catalogRevision retention', () => {
  it('preserves requiresVariant/has_variants on empty-variant bootstrap products and retains catalogRevision across Worker catalog egress', async () => {
    const hostRev = '9'.repeat(64);
    const bootstrap: PublicBootstrap = {
      merchantSlug: 'orbit-gadgets',
      currency: 'NGN',
      capabilities: ['catalog.read'],
      assets: {},
      route: {
        epoch: 1,
        routeId: 'home',
        canonicalPath: '/',
        params: {},
        publicDataRevision: hostRev,
      },
      catalog: {
        revision: hostRev,
        products: [
          {
            id: 'prod-var-oos',
            slug: 'orbit-fold',
            name: 'Orbit Fold (Variant Product)',
            price: 1_200_000,
            currency: 'NGN',
            image: null,
            available: false,
            requiresVariant: true,
            variants: [],
          },
        ],
      },
    };

    const seeded = seedBootstrapProductsMap(bootstrap, {});
    expect(seeded.get('prod-var-oos')).toMatchObject({
      id: 'prod-var-oos',
      requiresVariant: true,
      has_variants: true,
      variants: [],
    });

    const client = createBootstrapEdgeCatalogClient(
      '11111111-1111-4111-8111-111111111111',
      bootstrap
    );
    const searchRpc = await client.rpc('search_edge_storefront_catalog', {
      p_merchant_id: '11111111-1111-4111-8111-111111111111',
      p_limit: 12,
      p_page: 1,
    });
    const boundedSearch = boundWorkerCatalogSearchPayload(
      searchRpc.data
    ) as Record<string, unknown>;
    expect(boundedSearch.catalogRevision).toBe(hostRev);
    expect(
      (boundedSearch.products as Record<string, unknown>[])[0]
    ).toMatchObject({
      id: 'prod-var-oos',
      requiresVariant: true,
      has_variants: true,
    });

    const pdpRpc = await client.rpc('get_edge_storefront_product', {
      p_merchant_id: '11111111-1111-4111-8111-111111111111',
      p_product_slug: 'orbit-fold',
    });
    const boundedPdp = boundWorkerCatalogProductPayload(pdpRpc.data) as Record<
      string,
      unknown
    >;
    expect(boundedPdp.catalogRevision).toBe(hostRev);
    expect(boundedPdp.product).toMatchObject({
      id: 'prod-var-oos',
      requiresVariant: true,
      has_variants: true,
    });
  });
});
