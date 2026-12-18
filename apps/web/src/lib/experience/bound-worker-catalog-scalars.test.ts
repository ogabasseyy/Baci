// @vitest-environment node
import type { SupabaseClient } from '@supabase/supabase-js';
import { describe, expect, it, vi } from 'vitest';
import {
  boundWorkerCatalogProductPayload,
  boundWorkerCatalogSearchPayload,
  MAX_WORKER_CATALOG_RESPONSE_BYTES,
} from './bound-worker-catalog-payload';
import { handleWorkerEdgeCatalogOutbound } from './worker-edge-catalog-bridge';

const TRUSTED_MERCHANT_ID = '11111111-1111-4111-8111-111111111111';

describe('bound-worker-catalog-scalars and variantId PDP preservation', () => {
  it('pins requested variantId on >100-variant PDPs without sku param and enforces response budget on oversized scalar fields', async () => {
    const variants = Array.from({ length: 150 }, (_, idx) => ({
      id: `var-${idx}`,
      sku: `SKU-${idx}`,
      label: `Option ${idx}`,
      priceNgn: 900_000 + idx * 500,
      price: 900_000 + idx * 500,
      // First 110 variants are purchasable; requested var-140 is out-of-stock
      available: idx < 110,
      inStock: idx < 110,
    }));

    const rpc = vi.fn(async () => ({
      data: {
        merchantId: TRUSTED_MERCHANT_ID,
        generation: 4,
        availabilityGeneration: 2,
        product: {
          id: 'prod-150',
          slug: 'orbit-ultra',
          name: 'Orbit Ultra',
          priceNgn: 900_000,
          price: 900_000,
          available: true,
          inStock: true,
          variants,
        },
      },
      error: null,
    }));
    const anonClient = { rpc } as unknown as SupabaseClient;

    const res = await handleWorkerEdgeCatalogOutbound(
      new Request(
        'https://catalog.baci.internal/v1/product?productSlug=orbit-ultra&variantId=var-140'
      ),
      { merchantId: TRUSTED_MERCHANT_ID, anonClient }
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      product: { variants: Array<{ id: string }> };
    };
    expect(body.product.variants.length).toBeLessThanOrEqual(100);
    expect(body.product.variants.some((v) => v.id === 'var-140')).toBe(true);

    // Pathological >300 KiB scalar fields on single-variant product are bounded within 256 KiB
    const hugeScalarPayload = {
      merchantId: TRUSTED_MERCHANT_ID,
      generation: 1,
      availabilityGeneration: 1,
      catalogRevision: 'r'.repeat(5_000),
      product: {
        id: 'prod-huge',
        slug: 'orbit-huge',
        name: 'N'.repeat(200_000),
        brand: 'B'.repeat(80_000),
        imageUrl: `https://cdn.example.com/${'i'.repeat(50_000)}.webp`,
        description: 'D'.repeat(200_000),
        shortSpecs: 'S'.repeat(80_000),
        priceNgn: 500_000,
        price: 500_000,
        available: true,
        inStock: true,
        variants: [
          {
            id: 'var-huge',
            sku: 'SKU-HUGE',
            label: 'L'.repeat(200_000),
            priceNgn: 500_000,
            price: 500_000,
            available: true,
            inStock: true,
          },
        ],
      },
    };
    const bounded = boundWorkerCatalogProductPayload(
      hugeScalarPayload,
      null,
      'var-huge'
    ) as { product: { name: string; variants: Array<{ id: string }> } };
    const byteLen = Buffer.byteLength(JSON.stringify(bounded), 'utf8');
    expect(byteLen).toBeLessThanOrEqual(MAX_WORKER_CATALOG_RESPONSE_BYTES);
    expect(bounded.product.name.length).toBeLessThanOrEqual(512);
    expect(bounded.product.variants[0]?.id).toBe('var-huge');

    // 48-product search page with 6,000-character variant labels bounds scalars without dropping products
    const search48 = boundWorkerCatalogSearchPayload({
      merchantId: TRUSTED_MERCHANT_ID,
      generation: 1,
      availabilityGeneration: 1,
      products: Array.from({ length: 48 }, (_, idx) => ({
        id: `prod-page-${idx}`,
        slug: `slug-page-${idx}`,
        name: `Product ${idx}`,
        priceNgn: 100_000,
        price: 100_000,
        available: true,
        inStock: true,
        variants: [
          {
            id: `v-page-${idx}`,
            label: 'V'.repeat(6_000),
            priceNgn: 100_000,
            price: 100_000,
            available: true,
            inStock: true,
          },
        ],
      })),
      facets: { brands: [], conditions: [], totalMatches: 96 },
    }) as { products: Array<{ id: string; slug: string }> };
    expect(search48.products).toHaveLength(48);
    expect(search48.products.map((p) => p.id)).toEqual(
      Array.from({ length: 48 }, (_, idx) => `prod-page-${idx}`)
    );
    expect(
      Buffer.byteLength(JSON.stringify(search48), 'utf8')
    ).toBeLessThanOrEqual(MAX_WORKER_CATALOG_RESPONSE_BYTES);
  });
});
