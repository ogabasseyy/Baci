import type { SupabaseClient } from '@supabase/supabase-js';
import { describe, expect, it, vi } from 'vitest';
import { applyGoogleFeedInventoryOverlay } from './apply-google-feed-inventory-overlay';
import { buildGoogleFeedInventoryOverlay } from './build-google-feed-inventory-overlay';
import { getFeedStockCount } from './feed-stock';
import type { FeedProduct } from './feed-types';

describe('buildGoogleFeedInventoryOverlay published-merchant provenance guard', () => {
  it('does not infer effectivePolicy="off" from empty anchor RPC results when merchant is outside storefront_search_merchant_is_visible scope', async () => {
    const supabase = {
      from: vi.fn(() => ({
        select: () => ({
          eq: () => ({
            eq: () => ({
              order: () => ({
                range: async () => ({
                  data: [
                    {
                      id: 'prod-strict-unpublished',
                      status: 'active',
                      has_variants: false,
                      inventory_tracking_policy: 'serialized_strict',
                    },
                  ],
                  error: null,
                }),
              }),
            }),
          }),
        }),
      })),
      rpc: vi.fn((name: string) => {
        if (name === 'storefront_search_merchant_is_visible') {
          return Promise.resolve({ data: false, error: null });
        }
        if (name === 'get_mcp_search_serialized_anchor_policies') {
          return Promise.resolve({ data: [], error: null });
        }
        throw new Error(`Unexpected RPC: ${name}`);
      }),
    } as unknown as SupabaseClient;

    const overlay = await buildGoogleFeedInventoryOverlay(
      supabase,
      'merchant-unpublished'
    );
    expect(
      overlay.products['prod-strict-unpublished']?.effectivePolicy
    ).toBeUndefined();

    const baseProduct: FeedProduct = {
      id: 'prod-strict-unpublished',
      name: 'Serialized Strict Phone',
      description: 'Phone',
      price: 900_000,
      stock: 0,
      stock_quantity: 0,
      manage_stock: false,
      inventory_tracking_policy: 'serialized_strict',
    };
    const [hydrated] = applyGoogleFeedInventoryOverlay([baseProduct], overlay);
    expect(hydrated).toBeDefined();
    expect(getFeedStockCount(hydrated as FeedProduct)).toBe(0);
  });

  it('preserves tracked-strict deny and standard policies when manage_stock is false and stock is 0 on published merchants', async () => {
    const supabase = {
      from: vi.fn(() => ({
        select: () => ({
          eq: () => ({
            eq: () => ({
              order: () => ({
                range: async () => ({
                  data: [
                    {
                      id: 'prod-deny',
                      status: 'active',
                      has_variants: false,
                      inventory_tracking_policy: 'deny',
                    },
                    {
                      id: 'prod-standard',
                      status: 'active',
                      has_variants: false,
                      inventory_tracking_policy: 'standard',
                    },
                  ],
                  error: null,
                }),
              }),
            }),
          }),
        }),
      })),
      rpc: vi.fn((name: string) => {
        if (name === 'storefront_search_merchant_is_visible') {
          return Promise.resolve({ data: true, error: null });
        }
        if (name === 'get_mcp_search_serialized_anchor_policies') {
          return Promise.resolve({ data: [], error: null });
        }
        throw new Error(`Unexpected RPC: ${name}`);
      }),
    } as unknown as SupabaseClient;

    const overlay = await buildGoogleFeedInventoryOverlay(supabase, 'm-pub');
    const hydrated = applyGoogleFeedInventoryOverlay(
      [
        {
          id: 'prod-deny',
          name: 'Deny Phone',
          description: 'Phone',
          price: 500_000,
          stock: 0,
          stock_quantity: 0,
          manage_stock: false,
        },
        {
          id: 'prod-standard',
          name: 'Standard Phone',
          description: 'Phone',
          price: 500_000,
          stock: 0,
          stock_quantity: 0,
          manage_stock: false,
        },
      ],
      overlay
    );

    expect(hydrated).toHaveLength(2);
    expect(getFeedStockCount(hydrated[0] as FeedProduct)).toBe(0);
    expect(getFeedStockCount(hydrated[1] as FeedProduct)).toBe(0);
  });
});
