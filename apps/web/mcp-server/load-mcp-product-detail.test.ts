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
    select,
    rpc,
  };
}

const sanitizeString = (value: string, maxLength: number) =>
  value.trim().slice(0, maxLength);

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

  it('projects status and forwards verifiedPublishedMerchant=true so active anchor-off overrides resolve purchasable', async () => {
    const mock = makeSupabaseMock({
      product: {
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
      },
      anchorData: [],
    });

    const res = await loadMcpProductDetail({
      args: { product_id: 'p-strict-off' },
      getMerchantId: async () => 'merchant-1',
      supabase: mock.supabase,
      sanitizeString,
      formatPrice: (price) => `NGN ${price}`,
      getSafeCatalogImageUrl: () => undefined,
    });

    expect(mock.select.mock.calls[0]?.[0]).toContain('status');
    expect(res.structuredContent).toMatchObject({
      products: [{ id: 'p-strict-off', in_stock: true, base_in_stock: true }],
    });
  });
});
