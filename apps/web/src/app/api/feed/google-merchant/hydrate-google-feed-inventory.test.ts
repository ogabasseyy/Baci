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
});
