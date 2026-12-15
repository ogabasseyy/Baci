import type { SupabaseClient } from '@supabase/supabase-js';
import { describe, expect, it, vi } from 'vitest';
import { generateCurrentOpenAIProductFeed } from './current-feed-generator';
import type { OpenAIFeedProduct } from './feed-data';
import type { CurrentOpenAIFeedItem, Merchant } from './feed-types';
import { hydrateOpenAIFeedSerializedInventory } from './hydrate-openai-feed-serialized-inventory';

const merchant: Merchant = {
  id: 'merchant-unpublished',
  business_name: 'Private Store',
  payout_currency: 'NGN',
  slug: 'private-store',
};

describe('hydrateOpenAIFeedSerializedInventory published-merchant & active provenance guard', () => {
  it('does not infer effective_policy="off" when merchant is outside storefront_search_merchant_is_visible scope or product status is unverified', async () => {
    const rpc = vi.fn((name: string) =>
      name === 'storefront_search_merchant_is_visible'
        ? Promise.resolve({ data: false, error: null })
        : Promise.resolve({ data: [], error: null })
    );
    const supabase = { rpc } as unknown as SupabaseClient;

    const unpublishedMerchantProduct: OpenAIFeedProduct = {
      id: 'prod-strict-unpub',
      name: 'iPhone 16 Pro',
      description: 'Serialized strict simple product',
      status: 'active',
      slug: 'iphone-16-pro',
      price: 1_400_000,
      stock: 0,
      stock_quantity: 0,
      manage_stock: false,
      has_variants: false,
      inventory_tracking_policy: 'serialized_strict',
      images: ['https://cdn.example.com/iphone-16-pro.jpg'],
      variants: [],
    };
    const missingStatusProduct: OpenAIFeedProduct = {
      ...unpublishedMerchantProduct,
      id: 'prod-strict-no-status',
      status: undefined,
    };

    await hydrateOpenAIFeedSerializedInventory(
      supabase,
      'merchant-unpublished',
      [unpublishedMerchantProduct, missingStatusProduct]
    );

    expect(unpublishedMerchantProduct.effective_policy).toBeUndefined();
    expect(missingStatusProduct.effective_policy).toBeUndefined();

    const lines = generateCurrentOpenAIProductFeed(
      [unpublishedMerchantProduct, missingStatusProduct],
      merchant,
      'https://ogabassey.com'
    ).map((line) => JSON.parse(line) as CurrentOpenAIFeedItem);

    for (const item of lines) {
      expect(item.variants[0]?.availability).toEqual({
        available: false,
        status: 'out_of_stock',
        quantity: 0,
      });
    }
  });
});
