import type { SupabaseClient } from '@supabase/supabase-js';
import { describe, expect, it, vi } from 'vitest';
import { FEED_CONSTANTS } from './feed-constants';
import { getFeedStockCount } from './feed-stock';
import type { FeedProduct } from './feed-types';
import {
  applyGoogleFeedInventoryOverlay,
  buildGoogleFeedInventoryOverlay,
} from './hydrate-google-feed-inventory';

function createMockSupabase({
  productRows,
  anchorRows,
  variantRows,
}: {
  productRows: Record<string, unknown>[];
  anchorRows: Record<string, unknown>[];
  variantRows: Record<string, unknown>[];
}) {
  return {
    from: vi.fn(() => ({
      select: () => ({
        eq: () => ({
          eq: () => ({
            order: () => ({
              range: async () => ({ data: productRows, error: null }),
            }),
          }),
        }),
      }),
    })),
    rpc: vi.fn((name: string) => {
      if (name === 'get_mcp_search_serialized_anchor_policies') {
        return Promise.resolve({ data: anchorRows, error: null });
      }
      if (name === 'get_storefront_product_variants') {
        return {
          order: () => ({
            range: async () => ({ data: variantRows, error: null }),
          }),
        };
      }
      throw new Error(`Unexpected RPC: ${name}`);
    }),
  } as unknown as SupabaseClient;
}

describe('hydrate-google-feed-inventory', () => {
  it('hydrates continue, anchor-overridden simple products, and serialized variants for Google/Meta/TikTok stock counts', async () => {
    const supabase = createMockSupabase({
      productRows: [
        {
          id: 'prod-continue',
          status: 'active',
          has_variants: false,
          inventory_tracking_policy: 'continue',
        },
        {
          id: 'prod-anchor-off',
          status: 'active',
          has_variants: false,
          inventory_tracking_policy: 'serialized_strict',
        },
        {
          id: 'prod-variants',
          status: 'active',
          has_variants: true,
          inventory_tracking_policy: 'serialized_strict',
        },
      ],
      anchorRows: [],
      variantRows: [
        {
          id: 'var-stocked',
          product_id: 'prod-variants',
          effective_policy: 'serialized_strict',
          available_units: 4,
        },
        {
          id: 'var-depleted',
          product_id: 'prod-variants',
          effective_policy: 'serialized_strict',
          available_units: 0,
        },
      ],
    });

    const overlay = await buildGoogleFeedInventoryOverlay(
      supabase,
      'merchant-1'
    );
    const baseProducts: FeedProduct[] = [
      {
        id: 'prod-continue',
        name: 'Galaxy S25',
        description: 'Flagship',
        price: 1_200_000,
        stock: 0,
        stock_quantity: 0,
        manage_stock: true,
      },
      {
        id: 'prod-anchor-off',
        name: 'Pixel 9',
        description: 'Phone',
        price: 900_000,
        stock: 0,
        stock_quantity: 0,
        manage_stock: false,
      },
      {
        id: 'prod-variants',
        name: 'iPhone 15 Pro',
        description: 'Phone',
        price: 1_400_000,
        stock: 0,
        stock_quantity: 0,
        manage_stock: true,
        variants: [
          { id: 'var-stocked', stock_quantity: 0 },
          { id: 'var-depleted', stock_quantity: 5 },
        ],
      },
    ];

    const hydrated = applyGoogleFeedInventoryOverlay(baseProducts, overlay);

    const [continueProduct, anchorOffProduct, variantProduct] = hydrated;
    if (!continueProduct || !anchorOffProduct || !variantProduct) {
      throw new Error('Expected 3 hydrated products');
    }

    expect(getFeedStockCount(continueProduct)).toBe(
      FEED_CONSTANTS.UNLIMITED_STOCK_QUANTITY
    );
    expect(getFeedStockCount(anchorOffProduct)).toBe(
      FEED_CONSTANTS.UNLIMITED_STOCK_QUANTITY
    );
    expect(
      getFeedStockCount(variantProduct, variantProduct.variants?.[0])
    ).toBe(4);
    expect(
      getFeedStockCount(variantProduct, variantProduct.variants?.[1])
    ).toBe(0);
  });

  it('scopes targeted delta hydration by product IDs and drops missing or non-active products from the feed', async () => {
    const mockIn = vi.fn(async () => ({
      data: [
        {
          id: 'prod-targeted',
          status: 'active',
          has_variants: false,
          inventory_tracking_policy: 'continue',
        },
        {
          id: 'prod-unlimited-variants',
          status: 'active',
          has_variants: true,
          inventory_tracking_policy: 'serialized_then_unlimited',
        },
        {
          id: 'prod-draft',
          status: 'draft',
          has_variants: false,
          inventory_tracking_policy: 'off',
        },
      ],
      error: null,
    }));
    const supabase = {
      from: vi.fn(() => ({
        select: () => ({
          eq: () => ({
            in: mockIn,
          }),
        }),
      })),
      rpc: vi.fn(() => ({
        order: () => ({
          range: async () => ({ data: [], error: null }),
        }),
      })),
    } as unknown as SupabaseClient;

    const targetedOverlay = await buildGoogleFeedInventoryOverlay(
      supabase,
      'merchant-1',
      ['prod-targeted', 'prod-unlimited-variants', 'prod-draft', 'prod-deleted']
    );
    expect(mockIn).toHaveBeenCalledWith('id', [
      'prod-targeted',
      'prod-unlimited-variants',
      'prod-draft',
      'prod-deleted',
    ]);

    const hydrated = applyGoogleFeedInventoryOverlay(
      [
        {
          id: 'prod-targeted',
          name: 'Targeted Continue Phone',
          description: 'Phone',
          price: 500_000,
          stock: 0,
          stock_quantity: 0,
          manage_stock: true,
        },
        {
          id: 'prod-unlimited-variants',
          name: 'Unlimited Variant Phone',
          description: 'Phone',
          price: 700_000,
          stock: 0,
          stock_quantity: 0,
          manage_stock: true,
          variants: [{ id: 'var-missing-from-rpc', stock_quantity: 0 }],
        },
        {
          id: 'prod-draft',
          name: 'Draft Phone',
          description: 'Phone',
          price: 500_000,
          stock: 8,
          stock_quantity: 8,
          manage_stock: false,
        },
        {
          id: 'prod-deleted',
          name: 'Deleted Targeted Phone',
          description: 'Phone',
          price: 500_000,
          stock: 8,
          stock_quantity: 8,
          manage_stock: false,
        },
      ],
      targetedOverlay
    );

    expect(hydrated.map((product) => product.id)).toEqual([
      'prod-targeted',
      'prod-unlimited-variants',
    ]);
    expect(getFeedStockCount(hydrated[0] as FeedProduct)).toBe(
      FEED_CONSTANTS.UNLIMITED_STOCK_QUANTITY
    );
    const unlimitedVariantProduct = hydrated[1] as FeedProduct;
    expect(
      getFeedStockCount(
        unlimitedVariantProduct,
        unlimitedVariantProduct.variants?.[0]
      )
    ).toBe(FEED_CONSTANTS.UNLIMITED_STOCK_QUANTITY);
  });
});
