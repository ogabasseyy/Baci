import type { SupabaseClient } from '@supabase/supabase-js';
import { describe, expect, it, vi } from 'vitest';
import { buildMcpProductDetail } from './product-detail';

const product = {
  id: 'option-phone',
  name: 'Option Phone',
  slug: null,
  price: 100000,
  compare_at_price: null,
  images: [],
  description: null,
  stock_quantity: 0,
  manage_stock: true,
  condition: 'new',
  condition_detail: null,
  brand: null,
  category: null,
  has_variants: true,
  has_condition_offers: false,
  schema_markup: null,
};

describe('buildMcpProductDetail inventory SSoT & anchor policies', () => {
  it('marks simple partner-backed continue and serialized_then_unlimited products in stock at zero quantity', async () => {
    for (const inventory_tracking_policy of [
      'continue',
      'serialized_then_unlimited',
    ] as const) {
      const result = await buildMcpProductDetail({
        product: {
          ...product,
          has_variants: false,
          has_condition_offers: false,
          manage_stock: true,
          stock_quantity: 0,
          inventory_tracking_policy,
        },
        supabase: {
          rpc: vi.fn(async () => ({
            data:
              inventory_tracking_policy === 'serialized_then_unlimited'
                ? [
                    {
                      product_id: 'option-phone',
                      effective_policy: 'serialized_then_unlimited',
                      available_units: 0,
                    },
                  ]
                : [],
            error: null,
          })),
        } as unknown as SupabaseClient,
        formatPrice: String,
        getSafeCatalogImageUrl: () => undefined,
        merchantId: 'merchant-1',
      });

      expect(result.structuredContent).toMatchObject({
        products: [
          {
            in_stock: true,
            base_in_stock: true,
            stock_confidence: 'high',
            stock_level: 'In Stock',
          },
        ],
      });
    }
  });

  it('binds zero condition-offer allocations even on unmanaged or unlimited parents while honoring unbounded null allocations', async () => {
    const zeroAllocationSupabase = {
      rpc: vi.fn(async (name: string) =>
        name === 'get_storefront_offer_resolution'
          ? {
              data: [
                {
                  product_id: 'option-phone',
                  offer_id: 'offer-used',
                  condition: 'used',
                  price_basis: 75000,
                  allocatable_stock: 0,
                  effective_policy: 'serialized_then_unlimited',
                  parent_eligible: true,
                  grade: null,
                  condition_notes: null,
                },
              ],
              error: null,
            }
          : { data: [], error: null }
      ),
    } as unknown as SupabaseClient;

    const zeroOfferResult = await buildMcpProductDetail({
      product: {
        ...product,
        has_variants: false,
        has_condition_offers: true,
        manage_stock: false,
        stock_quantity: 0,
      },
      supabase: zeroAllocationSupabase,
      formatPrice: String,
      getSafeCatalogImageUrl: () => undefined,
      merchantId: 'merchant-1',
    });

    expect(zeroOfferResult.content[0].text).not.toContain('• used: 75000');
    expect(zeroOfferResult.structuredContent).toMatchObject({
      condition_offers: [
        {
          condition: 'used',
          stock_quantity: 0,
          availability: 'out_of_stock',
        },
      ],
    });
  });

  it('keeps base_in_stock false on variant products even when parent stock_quantity is positive', async () => {
    const supabase = {
      rpc: vi.fn(async () => ({
        data: [
          {
            attributes: { storage: '128GB' },
            price_override: null,
            stock_quantity: 0,
            condition: 'new',
            images: [],
          },
        ],
        error: null,
      })),
    } as unknown as SupabaseClient;

    const result = await buildMcpProductDetail({
      product: { ...product, stock_quantity: 5, has_variants: true },
      supabase,
      formatPrice: String,
      getSafeCatalogImageUrl: () => undefined,
      merchantId: 'merchant-1',
    });

    expect(result.structuredContent).toMatchObject({
      products: [{ base_in_stock: false, in_stock: false }],
    });
  });

  it('resolves anchor overrides in both directions (serialized_strict->off and off->serialized_strict)', async () => {
    const emptyAnchorSupabase = {
      rpc: vi.fn(async () => ({ data: [], error: null })),
    } as unknown as SupabaseClient;
    const baseStrictProduct = {
      ...product,
      has_variants: false,
      manage_stock: false,
      stock_quantity: 0,
      inventory_tracking_policy: 'serialized_strict',
    };
    const offResult = await buildMcpProductDetail({
      product: { ...baseStrictProduct, status: 'active' },
      supabase: emptyAnchorSupabase,
      formatPrice: String,
      getSafeCatalogImageUrl: () => undefined,
      merchantId: 'merchant-1',
      verifiedPublishedMerchant: true,
    });
    expect(offResult.structuredContent).toMatchObject({
      products: [{ in_stock: true, base_in_stock: true }],
    });

    const unverifiedOffResult = await buildMcpProductDetail({
      product: baseStrictProduct,
      supabase: emptyAnchorSupabase,
      formatPrice: String,
      getSafeCatalogImageUrl: () => undefined,
      merchantId: 'merchant-1',
    });
    expect(unverifiedOffResult.structuredContent).toMatchObject({
      products: [{ in_stock: false, base_in_stock: false }],
    });

    const strictAnchorOnOffParent = await buildMcpProductDetail({
      product: {
        ...product,
        has_variants: false,
        manage_stock: false,
        stock_quantity: 0,
        inventory_tracking_policy: 'off',
      },
      supabase: {
        rpc: vi.fn(async () => ({
          data: [
            {
              product_id: 'option-phone',
              effective_policy: 'serialized_strict',
              available_units: 0,
            },
          ],
          error: null,
        })),
      } as unknown as SupabaseClient,
      formatPrice: String,
      getSafeCatalogImageUrl: () => undefined,
      merchantId: 'merchant-1',
    });
    expect(strictAnchorOnOffParent.structuredContent).toMatchObject({
      products: [
        {
          in_stock: false,
          base_in_stock: false,
          stock_level: 'Out of Stock',
        },
      ],
    });
  });

  it('degrades simple product availability to unconfirmed on anchor RPC errors for both serialized and off parents', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const failingSupabase = {
      rpc: vi.fn(async () => ({
        data: null,
        error: { message: 'anchor rpc unavailable' },
      })),
    } as unknown as SupabaseClient;

    try {
      const serializedResult = await buildMcpProductDetail({
        product: {
          ...product,
          description: 'Simple flagship',
          has_variants: false,
          manage_stock: true,
          stock_quantity: 5,
          inventory_tracking_policy: 'serialized_strict',
        },
        supabase: failingSupabase,
        formatPrice: String,
        getSafeCatalogImageUrl: () => undefined,
        merchantId: 'merchant-1',
      });

      expect(serializedResult.content[0].text).toContain('Simple flagship');
      expect(serializedResult.structuredContent).toMatchObject({
        products: [
          {
            in_stock: null,
            base_in_stock: false,
            stock_confidence: 'unconfirmed',
            stock_level: 'Temporarily unverified',
          },
        ],
      });

      const nonSerializedResult = await buildMcpProductDetail({
        product: { ...product, has_variants: false, manage_stock: false, stock_quantity: 0, inventory_tracking_policy: 'off' },
        supabase: failingSupabase,
        formatPrice: String,
        getSafeCatalogImageUrl: () => undefined,
        merchantId: 'merchant-1',
      });
      expect(nonSerializedResult.structuredContent).toMatchObject({
        products: [
          {
            in_stock: null,
            base_in_stock: false,
            stock_confidence: 'unconfirmed',
            stock_level: 'Temporarily unverified',
          },
        ],
      });
    } finally {
      error.mockRestore();
    }
  });

  it('preserves serialized_strict variants with positive available_units even when scalar stock_quantity is null', async () => {
    const result = await buildMcpProductDetail({
      product: { ...product, manage_stock: true, has_variants: true },
      supabase: {
        rpc: vi.fn(async () => ({
          data: [{
            id: 'var-strict-null-scalar', attributes: { storage: '256GB' }, price_override: 120000, compare_at_price: null,
            stock_quantity: null, effective_policy: 'serialized_strict', available_units: 3, condition: 'new', images: [],
          }],
          error: null,
        })),
      } as unknown as SupabaseClient,
      formatPrice: String,
      getSafeCatalogImageUrl: () => undefined,
      merchantId: 'merchant-1',
    });
    expect(result.structuredContent).toMatchObject({
      products: [{ in_stock: true, stock_confidence: 'low' }],
      variants: [{ option_id: 'var-strict-null-scalar', stock: 3, availability: 'in_stock' }],
    });
  });
});
