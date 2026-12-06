import type { SupabaseClient } from '@supabase/supabase-js';
import { describe, expect, it, vi } from 'vitest';
import { MAX_WORKER_CATALOG_RESPONSE_BYTES } from './bound-worker-catalog-payload';
import { handleWorkerEdgeCatalogOutbound } from './worker-edge-catalog-bridge';

const TRUSTED_MERCHANT_ID = '11111111-1111-4111-8111-111111111111';
const SPOOFED_MERCHANT_ID = '99999999-9999-4999-8999-999999999999';

describe('worker-edge-catalog-bridge', () => {
  it('pins p_merchant_id to trusted context and ignores spoofed query/header tenant hints', async () => {
    const rpc = vi.fn(async () => ({
      data: {
        merchantId: TRUSTED_MERCHANT_ID,
        generation: 2,
        availabilityGeneration: 5,
        title: 'Featured Devices',
        categoryExists: true,
        products: [],
        facets: { brands: [], conditions: [], totalMatches: 0 },
      },
      error: null,
    }));
    const anonClient = { rpc } as unknown as SupabaseClient;

    const res = await handleWorkerEdgeCatalogOutbound(
      new Request(
        `https://catalog.baci.internal/v1/search?q=orbit&limit=12&merchantId=${SPOOFED_MERCHANT_ID}`,
        { headers: { 'x-merchant-id': SPOOFED_MERCHANT_ID } }
      ),
      { merchantId: TRUSTED_MERCHANT_ID, anonClient }
    );

    expect(res.status).toBe(200);
    expect(rpc).toHaveBeenCalledWith('search_edge_storefront_catalog', {
      p_merchant_id: TRUSTED_MERCHANT_ID,
      p_query: 'orbit',
      p_category_slug: null,
      p_category_id: null,
      p_brand: null,
      p_condition: null,
      p_limit: 12,
      p_page: 1,
    });
  });

  it('denies unapproved origin and method independently, validates inputs with Zod, and omits body on all HEAD responses', async () => {
    const rpc = vi.fn(async () => ({
      data: {
        merchantId: TRUSTED_MERCHANT_ID,
        generation: 1,
        availabilityGeneration: 1,
        product: null,
      },
      error: null,
    }));
    const anonClient = { rpc } as unknown as SupabaseClient;

    const deniedOrigin = await handleWorkerEdgeCatalogOutbound(
      new Request('https://evil.example/v1/product?productSlug=orbit-pro'),
      { merchantId: TRUSTED_MERCHANT_ID, anonClient }
    );
    expect(deniedOrigin.status).toBe(403);
    expect(rpc).not.toHaveBeenCalled();

    const deniedMethod = await handleWorkerEdgeCatalogOutbound(
      new Request(
        'https://catalog.baci.internal/v1/product?productSlug=orbit-pro',
        { method: 'POST' }
      ),
      { merchantId: TRUSTED_MERCHANT_ID, anonClient }
    );
    expect(deniedMethod.status).toBe(403);
    expect(rpc).not.toHaveBeenCalled();

    const invalidQuery = await handleWorkerEdgeCatalogOutbound(
      new Request(
        `https://catalog.baci.internal/v1/search?brand=${'a'.repeat(220)}`
      ),
      { merchantId: TRUSTED_MERCHANT_ID, anonClient }
    );
    expect(invalidQuery.status).toBe(400);
    expect(rpc).not.toHaveBeenCalled();

    const headInvalidId = await handleWorkerEdgeCatalogOutbound(
      new Request(
        'https://catalog.baci.internal/v1/product?productId=not-a-uuid',
        { method: 'HEAD' }
      ),
      { merchantId: TRUSTED_MERCHANT_ID, anonClient }
    );
    expect(headInvalidId.status).toBe(200);
    expect(await headInvalidId.text()).toBe('');

    const pdp = await handleWorkerEdgeCatalogOutbound(
      new Request(
        'https://catalog.baci.internal/v1/product?productSlug=orbit-pro'
      ),
      { merchantId: TRUSTED_MERCHANT_ID, anonClient }
    );
    expect(pdp.status).toBe(200);
    expect(rpc).toHaveBeenCalledWith('get_edge_storefront_product', {
      p_merchant_id: TRUSTED_MERCHANT_ID,
      p_product_slug: 'orbit-pro',
      p_product_id: null,
      p_sku: null,
      p_category_slug: null,
      p_category_id: null,
    });
  });

  it('bounds variant-heavy search pages and 150-variant PDPs within the 256 KiB and 100-variant Worker limits', async () => {
    const buildVariants = (count: number, availIdx: number) =>
      Array.from({ length: count }, (_, idx) => ({
        id: `var-${idx}`,
        sku: `SKU-${idx}`,
        label: `Config ${idx} / Ultra Storage Edition`,
        priceNgn: 850000 + idx * 1000,
        price: 850000 + idx * 1000,
        available: idx === availIdx,
        inStock: idx === availIdx,
      }));

    const heavyProducts = Array.from({ length: 48 }, (_, pIdx) => ({
      id: `prod-${pIdx}`,
      slug: `orbit-pro-${pIdx}`,
      name: `Orbit Pro Flagship ${pIdx}`,
      priceNgn: 850000,
      price: 850000,
      currency: 'NGN',
      available: true,
      inStock: true,
      has_variants: true,
      requiresVariant: true,
      shortSpecs: 'x'.repeat(240),
      description: 'd'.repeat(600),
      variants: buildVariants(130, 125),
    }));

    const rpc = vi.fn(async (fn: string) => {
      if (fn === 'search_edge_storefront_catalog') {
        return {
          data: {
            merchantId: TRUSTED_MERCHANT_ID,
            generation: 3,
            availabilityGeneration: 7,
            title: 'Heavy Collection',
            categoryExists: true,
            products: heavyProducts,
            facets: {
              brands: [{ value: 'Orbit', count: 48 }],
              conditions: [{ value: 'New', count: 48 }],
              totalMatches: 96,
            },
          },
          error: null,
        };
      }
      return {
        data: {
          merchantId: TRUSTED_MERCHANT_ID,
          generation: 3,
          availabilityGeneration: 7,
          product: {
            ...heavyProducts[0],
            variants: buildVariants(150, 10),
          },
        },
        error: null,
      };
    });

    const anonClient = { rpc } as unknown as SupabaseClient;
    const searchRes = await handleWorkerEdgeCatalogOutbound(
      new Request('https://catalog.baci.internal/v1/search?limit=48&page=1'),
      { merchantId: TRUSTED_MERCHANT_ID, anonClient }
    );
    expect(searchRes.status).toBe(200);
    const searchRaw = await searchRes.text();
    expect(Buffer.byteLength(searchRaw, 'utf8')).toBeLessThanOrEqual(
      MAX_WORKER_CATALOG_RESPONSE_BYTES
    );
    const searchJson = JSON.parse(searchRaw) as {
      products: Array<{
        available: boolean;
        variants: Array<{ id: string; available: boolean }>;
      }>;
      facets: { totalMatches: number };
    };
    expect(searchJson.facets.totalMatches).toBe(96);
    expect(searchJson.products.length).toBeGreaterThan(0);
    for (const prod of searchJson.products) {
      expect(prod.available).toBe(true);
      expect(prod.variants.length).toBeGreaterThanOrEqual(1);
      expect(prod.variants.length).toBeLessThanOrEqual(100);
      expect(prod.variants[0]?.id).toBe('var-125');
    }

    const pdpRes = await handleWorkerEdgeCatalogOutbound(
      new Request(
        'https://catalog.baci.internal/v1/product?productSlug=orbit-pro-0&sku=SKU-145'
      ),
      { merchantId: TRUSTED_MERCHANT_ID, anonClient }
    );
    expect(pdpRes.status).toBe(200);
    const pdpRaw = await pdpRes.text();
    expect(Buffer.byteLength(pdpRaw, 'utf8')).toBeLessThanOrEqual(
      MAX_WORKER_CATALOG_RESPONSE_BYTES
    );
    const pdpJson = JSON.parse(pdpRaw) as {
      product: { variants: Array<{ sku: string }> };
    };
    expect(pdpJson.product.variants.length).toBeLessThanOrEqual(100);
    expect(pdpJson.product.variants[0]?.sku).toBe('SKU-145');
  });

  it('strips poisoned internal RPC fields (cost_price, supplier, margin, stock_quantity) at the catalog egress boundary', async () => {
    const rpc = vi.fn(async (fn: string) => {
      const poisonedProduct = {
        id: 'prod-poisoned',
        slug: 'orbit-pro',
        name: 'Orbit Pro',
        price: 950000,
        available: true,
        cost_price: 610000,
        costPrice: 610000,
        supplier: 'Shenzhen Direct Ltd',
        margin: 0.35,
        stock_quantity: 42,
        variants: [
          {
            id: 'v-1',
            sku: 'ORB-1',
            label: '256GB',
            price: 950000,
            available: true,
            cost_price: 600000,
            wholesale_price: 650000,
            stock_quantity: 12,
          },
        ],
      };
      if (fn === 'search_edge_storefront_catalog') {
        return {
          data: {
            merchantId: TRUSTED_MERCHANT_ID,
            generation: 1,
            availabilityGeneration: 1,
            title: 'Featured',
            categoryExists: true,
            internalSqlDebug: 'secret',
            products: [poisonedProduct],
            facets: {
              brands: [{ value: 'Orbit', count: 1, internalCostSum: 610000 }],
              conditions: [{ value: 'New', count: 1 }],
              totalMatches: 1,
            },
          },
          error: null,
        };
      }
      return {
        data: {
          merchantId: TRUSTED_MERCHANT_ID,
          generation: 1,
          availabilityGeneration: 1,
          internalAuditToken: 'secret',
          product: poisonedProduct,
        },
        error: null,
      };
    });
    const ctx = {
      merchantId: TRUSTED_MERCHANT_ID,
      anonClient: { rpc } as unknown as SupabaseClient,
    };
    const searchRes = await handleWorkerEdgeCatalogOutbound(
      new Request('https://catalog.baci.internal/v1/search?q=orbit'),
      ctx
    );
    const pdpRes = await handleWorkerEdgeCatalogOutbound(
      new Request(
        'https://catalog.baci.internal/v1/product?productSlug=orbit-pro'
      ),
      ctx
    );
    expect(searchRes.status).toBe(200);
    expect(pdpRes.status).toBe(200);
    const [sRaw, pRaw] = [await searchRes.text(), await pdpRes.text()];
    expect(sRaw).toContain('"prod-poisoned"');
    expect(pRaw).toContain('"ORB-1"');
    const combined = `${sRaw}\n${pRaw}`;
    for (const banned of 'cost_price|costPrice|610000|600000|Shenzhen Direct|margin|wholesale_price|stock_quantity|secret'.split(
      '|'
    )) {
      expect(combined).not.toContain(banned);
    }
  });
});
