import type { SupabaseClient } from '@supabase/supabase-js';
import { describe, expect, it, vi } from 'vitest';
import { generateCurrentOpenAIProductFeed } from './current-feed-generator';
import type { OpenAIFeedProduct } from './feed-data';
import type { CurrentOpenAIFeedItem, Merchant } from './feed-types';
import { hydrateOpenAIFeedSerializedInventory } from './hydrate-openai-feed-serialized-inventory';

const merchant: Merchant = {
  id: 'merchant-1',
  business_name: 'Ogabassey',
  payout_currency: 'NGN',
  slug: 'ogabassey',
};

describe('hydrateOpenAIFeedSerializedInventory public variant RPC loading', () => {
  it('loads selectable public variants via get_storefront_product_variants when anon RLS returns variants: []', async () => {
    const rpc = vi.fn((name: string) => {
      if (name === 'get_storefront_product_variants') {
        return {
          order: () => ({
            range: async () => ({
              data: [
                {
                  id: 'var-off',
                  product_id: 'prod-anon-variants',
                  sku: 'SKU-OFF',
                  attributes: { storage: '128GB' },
                  condition: 'new',
                  price_override: 920_000,
                  stock_quantity: 0,
                  primary_image: 'https://cdn.example.com/128.jpg',
                  effective_policy: 'off',
                  available_units: 0,
                },
                {
                  id: 'var-strict-0',
                  product_id: 'prod-anon-variants',
                  sku: 'SKU-STRICT-0',
                  attributes: { storage: '256GB' },
                  condition: 'new',
                  price_override: 990_000,
                  stock_quantity: 5,
                  primary_image: 'https://cdn.example.com/256.jpg',
                  effective_policy: 'serialized_strict',
                  available_units: 0,
                },
              ],
              error: null,
            }),
          }),
        };
      }
      return Promise.resolve({ data: [], error: null });
    });
    const supabase = { rpc } as unknown as SupabaseClient;

    const product: OpenAIFeedProduct = {
      id: 'prod-anon-variants',
      name: 'iPhone 15 Pro',
      description: 'Anon variant feed test',
      slug: 'iphone-15-pro',
      price: 920_000,
      stock: 0,
      stock_quantity: 0,
      manage_stock: false,
      has_variants: true,
      inventory_tracking_policy: 'serialized_strict',
      images: ['https://cdn.example.com/iphone-15-pro.jpg'],
      // Anon PostgREST embed returns [] because product_variants RLS is authenticated-only
      variants: [],
    };

    await hydrateOpenAIFeedSerializedInventory(supabase, 'merchant-1', [
      product,
    ]);

    expect(rpc).toHaveBeenCalledWith('get_storefront_product_variants', {
      p_product_ids: ['prod-anon-variants'],
    });

    const [line] = generateCurrentOpenAIProductFeed(
      [product],
      merchant,
      'https://ogabassey.com'
    );
    const parsed = JSON.parse(line ?? '{}') as CurrentOpenAIFeedItem;
    expect(parsed.variants.map((v) => [v.id, v.availability])).toEqual([
      ['SKU-OFF', { available: true, status: 'in_stock', quantity: null }],
      [
        'SKU-STRICT-0',
        { available: false, status: 'out_of_stock', quantity: 0 },
      ],
    ]);
  });
});
