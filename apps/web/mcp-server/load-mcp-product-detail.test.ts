import type { SupabaseClient } from '@supabase/supabase-js';
import { describe, expect, it, vi } from 'vitest';
import { loadMcpProductDetail } from './load-mcp-product-detail';

function makeSupabaseMock({
  product = null,
  productError = null,
  anchorData = [],
}: {
  product?: Record<string, unknown> | null;
  productError?: { code?: string; message: string } | null;
  anchorData?: unknown[];
}) {
  const single = vi.fn(async () => ({ data: product, error: productError }));
  const limit = vi.fn(() => ({ single }));
  const eqOrIlike = vi.fn(() => ({ limit, eq: eqOrIlike, ilike: eqOrIlike }));
  const select = vi.fn(() => ({ eq: eqOrIlike }));
  const from = vi.fn(() => ({ select }));
  const rpc = vi.fn(async () => ({ data: anchorData, error: null }));
  return {
    supabase: { from, rpc } as unknown as SupabaseClient,
    eqOrIlike,
    select,
    rpc,
  };
}

const sanitizeString = (value: string, maxLength: number) =>
  value.trim().slice(0, maxLength);

const baseStrictOffProduct = {
  id: 'p-strict-off',
  name: 'iPhone 16',
  slug: 'iphone-16',
  status: 'active',
  price: 1200000,
  compare_at_price: null,
  images: [],
  description: null,
  stock_quantity: 0,
  manage_stock: false,
  inventory_tracking_policy: 'serialized_strict',
  condition: 'new',
  condition_detail: null,
  brand: 'Apple',
  category: 'Smartphones',
  has_variants: false,
  has_condition_offers: false,
  schema_markup: null,
};

describe('loadMcpProductDetail', () => {
  it('returns unavailable when merchant resolution fails and invalid_input when lookup identifiers are blank', async () => {
    const { supabase } = makeSupabaseMock({});
    const missingMerchant = await loadMcpProductDetail({
      args: { product_id: 'p1' },
      getMerchantId: async () => null,
      supabase,
      sanitizeString,
      formatPrice: String,
      getSafeCatalogImageUrl: () => undefined,
    });
    expect(missingMerchant.structuredContent).toMatchObject({
      status: 'unavailable',
      products: [],
    });

    const missingInput = await loadMcpProductDetail({
      args: { product_id: '   ' },
      getMerchantId: async () => 'merchant-1',
      supabase,
      sanitizeString,
      formatPrice: String,
      getSafeCatalogImageUrl: () => undefined,
    });
    expect(missingInput.structuredContent).toMatchObject({
      status: 'invalid_input',
      products: [],
    });

    const wildcardOnlyName = await loadMcpProductDetail({
      args: { product_name: '%_%' },
      getMerchantId: async () => 'merchant-1',
      supabase,
      sanitizeString,
      formatPrice: String,
      getSafeCatalogImageUrl: () => undefined,
    });
    expect(wildcardOnlyName.structuredContent).toMatchObject({
      status: 'invalid_input',
      products: [],
    });

    const literalWildcardMock = makeSupabaseMock({
      productError: { code: 'PGRST116', message: '0 rows' },
    });
    await loadMcpProductDetail({
      args: { product_name: '100% Cotton_Case\\Pro' },
      getMerchantId: async () => 'merchant-1',
      supabase: literalWildcardMock.supabase,
      sanitizeString,
      formatPrice: String,
      getSafeCatalogImageUrl: () => undefined,
    });
    expect(literalWildcardMock.eqOrIlike).toHaveBeenCalledWith(
      'name',
      '%100\\% Cotton\\_Case\\\\Pro%'
    );
  });

  it('distinguishes PGRST116 not_found from unexpected database lookup errors', async () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      const notFoundMock = makeSupabaseMock({
        productError: { code: 'PGRST116', message: '0 rows' },
      });
      const notFound = await loadMcpProductDetail({
        args: { product_name: 'Missing Phone' },
        getMerchantId: async () => 'merchant-1',
        supabase: notFoundMock.supabase,
        sanitizeString,
        formatPrice: String,
        getSafeCatalogImageUrl: () => undefined,
      });
      expect(notFound.structuredContent).toMatchObject({
        status: 'not_found',
        products: [],
      });

      const dbFailMock = makeSupabaseMock({
        productError: { code: '57014', message: 'statement timeout' },
      });
      const unavailable = await loadMcpProductDetail({
        args: { product_id: 'p1' },
        getMerchantId: async () => 'merchant-1',
        supabase: dbFailMock.supabase,
        sanitizeString,
        formatPrice: String,
        getSafeCatalogImageUrl: () => undefined,
      });
      expect(unavailable.structuredContent).toMatchObject({
        status: 'unavailable',
        products: [],
      });
    } finally {
      errorSpy.mockRestore();
    }
  });

  it('verifies merchant publication before inferring anchor-off overrides and blocks unpublished merchants fail-closed', async () => {
    const publishedMock = makeSupabaseMock({
      product: {
        ...baseStrictOffProduct,
        merchants: { is_published: true, is_platform_admin: false },
      },
      anchorData: [],
    });
    const publishedRes = await loadMcpProductDetail({
      args: { product_id: 'p-strict-off' },
      getMerchantId: async () => 'merchant-1',
      supabase: publishedMock.supabase,
      sanitizeString,
      formatPrice: (price) => `NGN ${price}`,
      getSafeCatalogImageUrl: () => undefined,
    });
    expect(publishedMock.select.mock.calls[0]?.[0]).toContain(
      'merchants(is_published, is_platform_admin)'
    );
    expect(publishedRes.structuredContent).toMatchObject({
      products: [{ id: 'p-strict-off', in_stock: true, base_in_stock: true }],
    });

    const unpublishedMock = makeSupabaseMock({
      product: {
        ...baseStrictOffProduct,
        merchants: { is_published: false, is_platform_admin: false },
      },
      anchorData: [],
    });
    const unpublishedRes = await loadMcpProductDetail({
      args: { product_id: 'p-strict-off' },
      getMerchantId: async () => 'merchant-1',
      supabase: unpublishedMock.supabase,
      sanitizeString,
      formatPrice: String,
      getSafeCatalogImageUrl: () => undefined,
    });
    expect(unpublishedRes.structuredContent).toMatchObject({
      status: 'unavailable',
      products: [],
    });

    // Missing/unverified merchant relation keeps verifiedPublishedMerchant=false (no anchor-off promotion)
    const unverifiedMock = makeSupabaseMock({
      product: baseStrictOffProduct,
      anchorData: [],
    });
    const unverifiedRes = await loadMcpProductDetail({
      args: { product_id: 'p-strict-off' },
      getMerchantId: async () => 'merchant-1',
      supabase: unverifiedMock.supabase,
      sanitizeString,
      formatPrice: String,
      getSafeCatalogImageUrl: () => undefined,
    });
    expect(unverifiedRes.structuredContent).toMatchObject({
      products: [{ id: 'p-strict-off', in_stock: false, base_in_stock: false }],
    });
  });
});
