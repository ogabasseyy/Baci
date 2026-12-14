import type { SupabaseClient } from '@supabase/supabase-js';
import { describe, expect, it, vi } from 'vitest';
import { loadMcpProductDetail } from './load-mcp-product-detail';

function makeSupabaseMock({
  product = null,
  products,
  productError = null,
  anchorData = [],
  merchantVisible = true,
  visibilityError = null,
}: {
  product?: Record<string, unknown> | null;
  products?: Record<string, unknown>[];
  productError?: { code?: string; message: string } | null;
  anchorData?: unknown[];
  merchantVisible?: boolean | null;
  visibilityError?: { message: string } | null;
}) {
  const resolvedRows = products ?? (product ? [product] : []);
  const single = vi.fn(async () => ({ data: product, error: productError }));
  const limit = vi.fn(() => ({
    single,
    // biome-ignore lint/suspicious/noThenProperty: mimics PostgrestFilterBuilder PromiseLike
    then: (
      onFulfilled?: (value: {
        data: Record<string, unknown>[] | null;
        error: { code?: string; message: string } | null;
      }) => unknown
    ) =>
      Promise.resolve({
        data: productError ? null : resolvedRows,
        error: productError,
      }).then(onFulfilled),
  }));
  const chain: {
    limit: typeof limit;
    order: ReturnType<typeof vi.fn>;
    eq: ReturnType<typeof vi.fn>;
    ilike: ReturnType<typeof vi.fn>;
  } = {
    limit,
    order: vi.fn(() => chain),
    eq: vi.fn(() => chain),
    ilike: vi.fn(() => chain),
  };
  const eqOrIlike = vi.fn(() => chain);
  chain.eq = eqOrIlike;
  chain.ilike = eqOrIlike;
  const select = vi.fn(() => chain);
  const from = vi.fn(() => ({ select }));
  const rpc = vi.fn(async (fnName: string) =>
    fnName === 'storefront_search_merchant_is_visible'
      ? { data: merchantVisible, error: visibilityError }
      : { data: anchorData, error: null }
  );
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

const runDetail = (
  args: { product_id?: string; product_name?: string },
  supabase: SupabaseClient,
  merchantId: string | null = 'merchant-1'
) =>
  loadMcpProductDetail({
    args,
    getMerchantId: async () => merchantId,
    supabase,
    sanitizeString,
    formatPrice: (price) => `NGN ${price}`,
    getSafeCatalogImageUrl: () => undefined,
  });

describe('loadMcpProductDetail', () => {
  it('returns unavailable when merchant resolution fails and invalid_input when lookup identifiers are blank', async () => {
    const { supabase } = makeSupabaseMock({});
    const missingMerchant = await runDetail({ product_id: 'p1' }, supabase, null);
    expect(missingMerchant.structuredContent).toMatchObject({
      status: 'unavailable',
      products: [],
    });

    const missingInput = await runDetail({ product_id: '   ' }, supabase);
    expect(missingInput.structuredContent).toMatchObject({
      status: 'invalid_input',
      products: [],
    });

    const wildcardOnlyName = await runDetail({ product_name: '%_%' }, supabase);
    expect(wildcardOnlyName.structuredContent).toMatchObject({
      status: 'invalid_input',
      products: [],
    });

    const literalWildcardMock = makeSupabaseMock({
      productError: { code: 'PGRST116', message: '0 rows' },
    });
    await runDetail(
      { product_name: '100% Cotton_Case\\Pro' },
      literalWildcardMock.supabase
    );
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
      const notFound = await runDetail(
        { product_name: 'Missing Phone' },
        notFoundMock.supabase
      );
      expect(notFound.structuredContent).toMatchObject({
        status: 'not_found',
        products: [],
      });

      const invalidUuidMock = makeSupabaseMock({
        productError: {
          code: '22P02',
          message: 'invalid input syntax for type uuid: "not-a-uuid"',
        },
      });
      const invalidUuidNotFound = await runDetail(
        { product_id: 'not-a-uuid' },
        invalidUuidMock.supabase
      );
      expect(invalidUuidNotFound.structuredContent).toMatchObject({
        status: 'not_found',
        products: [],
      });
      expect(errorSpy).not.toHaveBeenCalled();

      const dbFailMock = makeSupabaseMock({
        productError: { code: '57014', message: 'statement timeout' },
      });
      const unavailable = await runDetail({ product_id: 'p1' }, dbFailMock.supabase);
      expect(unavailable.structuredContent).toMatchObject({
        status: 'unavailable',
        products: [],
      });
    } finally {
      errorSpy.mockRestore();
    }
  });

  it('verifies merchant visibility via storefront_search_merchant_is_visible without selecting revoked is_platform_admin and blocks hidden merchants fail-closed', async () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      const publishedMock = makeSupabaseMock({
        product: baseStrictOffProduct,
        anchorData: [],
        merchantVisible: true,
      });
      const publishedRes = await loadMcpProductDetail({
        args: { product_id: 'p-strict-off' },
        getMerchantId: async () => 'merchant-1',
        supabase: publishedMock.supabase,
        sanitizeString,
        formatPrice: (price) => `NGN ${price}`,
        getSafeCatalogImageUrl: () => undefined,
      });
      expect(publishedMock.select.mock.calls[0]?.[0]).not.toContain(
        'is_platform_admin'
      );
      expect(publishedMock.rpc).toHaveBeenCalledWith(
        'storefront_search_merchant_is_visible',
        { p_merchant_id: 'merchant-1' }
      );
      expect(publishedRes.structuredContent).toMatchObject({
        products: [{ id: 'p-strict-off', in_stock: true, base_in_stock: true }],
      });

      const unpublishedMock = makeSupabaseMock({
        product: baseStrictOffProduct,
        anchorData: [],
        merchantVisible: false,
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
      expect(unpublishedMock.select).not.toHaveBeenCalled();

      const rpcErrorMock = makeSupabaseMock({
        product: baseStrictOffProduct,
        merchantVisible: null,
        visibilityError: { message: 'visibility rpc failed' },
      });
      const rpcErrorRes = await loadMcpProductDetail({
        args: { product_id: 'p-strict-off' },
        getMerchantId: async () => 'merchant-1',
        supabase: rpcErrorMock.supabase,
        sanitizeString,
        formatPrice: String,
        getSafeCatalogImageUrl: () => undefined,
      });
      expect(rpcErrorRes.structuredContent).toMatchObject({
        status: 'unavailable',
        products: [],
      });
    } finally {
      errorSpy.mockRestore();
    }
  });

  it('prefers an exact case-insensitive name match and rejects ambiguous multi-row substring matches', async () => {
    const exactPrefMock = makeSupabaseMock({
      products: [
        { ...baseStrictOffProduct, id: 'p-pro', name: 'iPhone 16 Pro' },
        { ...baseStrictOffProduct, id: 'p-exact', name: 'iPhone 16' },
      ],
    });
    const exactRes = await loadMcpProductDetail({
      args: { product_name: 'iphone 16' },
      getMerchantId: async () => 'merchant-1',
      supabase: exactPrefMock.supabase,
      sanitizeString,
      formatPrice: String,
      getSafeCatalogImageUrl: () => undefined,
    });
    expect(exactRes.structuredContent).toMatchObject({
      products: [{ id: 'p-exact', name: 'iPhone 16' }],
    });

    const ambiguousMock = makeSupabaseMock({
      products: [
        { ...baseStrictOffProduct, id: 'p-plus', name: 'iPhone 16 Plus' },
        { ...baseStrictOffProduct, id: 'p-pro', name: 'iPhone 16 Pro' },
      ],
    });
    const ambiguousRes = await loadMcpProductDetail({
      args: { product_name: 'iPhone 16' },
      getMerchantId: async () => 'merchant-1',
      supabase: ambiguousMock.supabase,
      sanitizeString,
      formatPrice: String,
      getSafeCatalogImageUrl: () => undefined,
    });
    expect(ambiguousRes.structuredContent).toMatchObject({
      status: 'not_found',
      products: [],
      message: expect.stringContaining('p-plus'),
    });
  });
});
