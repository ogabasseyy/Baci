import type { SupabaseClient } from '@supabase/supabase-js';
import { describe, expect, it, vi } from 'vitest';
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
});
