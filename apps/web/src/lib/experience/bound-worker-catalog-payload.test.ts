// @vitest-environment node
import { describe, expect, it } from 'vitest';
import {
  boundWorkerCatalogProductPayload,
  boundWorkerCatalogSearchPayload,
  MAX_WORKER_CATALOG_RESPONSE_BYTES,
} from './bound-worker-catalog-payload';

describe('bound-worker-catalog-payload', () => {
  it('strips non-public fields while preserving public catalog search and product envelopes within 256 KiB', () => {
    const search = boundWorkerCatalogSearchPayload({
      merchantId: '11111111-1111-4111-8111-111111111111',
      generation: 3,
      availabilityGeneration: 2,
      catalogRevision: 'a'.repeat(64),
      internalSecret: 'never-leak',
      products: [
        {
          id: 'p1',
          slug: 'orbit-phone',
          name: 'Orbit Phone',
          priceNgn: 500_000,
          price: 500_000,
          cost_price: 350_000,
          supplier: 'Wholesale Private',
          available: true,
          inStock: true,
          variants: [
            {
              id: 'v1',
              sku: 'SKU-1',
              label: '128GB',
              cost_price: 340_000,
              available: true,
              inStock: true,
            },
          ],
        },
      ],
      facets: {
        brands: [{ value: 'Orbit', count: 1, secret: 'x' }],
        conditions: [{ value: 'new', count: 1 }],
        totalMatches: 1,
      },
    }) as Record<string, unknown>;

    expect(search.internalSecret).toBeUndefined();
    const first = (search.products as Record<string, unknown>[])[0];
    expect(first?.cost_price).toBeUndefined();
    expect(first?.supplier).toBeUndefined();
    expect(
      (first?.variants as Record<string, unknown>[])[0]?.cost_price
    ).toBeUndefined();
    expect(Buffer.byteLength(JSON.stringify(search), 'utf8')).toBeLessThan(
      MAX_WORKER_CATALOG_RESPONSE_BYTES
    );

    const pdp = boundWorkerCatalogProductPayload(
      {
        merchantId: '11111111-1111-4111-8111-111111111111',
        generation: 3,
        availabilityGeneration: 2,
        secretNote: 'drop-me',
        product: {
          id: 'p1',
          slug: 'orbit-phone',
          name: 'Orbit Phone',
          cost_price: 350_000,
          variants: Array.from({ length: 120 }, (_, i) => ({
            id: `v-${i}`,
            sku: `S-${i}`,
            label: `Opt ${i}`,
            available: i < 50,
            inStock: i < 50,
          })),
        },
      },
      'S-115',
      'v-119'
    ) as {
      secretNote?: unknown;
      product: { cost_price?: unknown; variants: Array<{ id: string }> };
    };
    expect(pdp.secretNote).toBeUndefined();
    expect(pdp.product.cost_price).toBeUndefined();
    expect(pdp.product.variants.length).toBeLessThanOrEqual(100);
    expect(pdp.product.variants.some((v) => v.id === 'v-119')).toBe(true);
    expect(pdp.product.variants.some((v) => v.id === 'v-115')).toBe(true);
  });
});
