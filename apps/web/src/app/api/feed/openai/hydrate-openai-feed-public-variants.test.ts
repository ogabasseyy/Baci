import type { SupabaseClient } from '@supabase/supabase-js';
import { describe, expect, it, vi } from 'vitest';
import type { OpenAIFeedProduct } from './feed-data';
import { hydrateOpenAIFeedPublicVariants } from './hydrate-openai-feed-public-variants';

describe('hydrateOpenAIFeedPublicVariants', () => {
  it('populates missing variants for has_variants products via get_storefront_product_variants and throws on RPC failure', async () => {
    const rpc = vi.fn().mockResolvedValue({
      data: [
        {
          id: 'var-1',
          product_id: 'PROD-1',
          sku: 'SKU-1',
          attributes: { storage: '256GB', dual_sim: true },
          condition: 'new',
          price_override: 750_000,
          stock_quantity: 2,
          primary_image: 'https://cdn.example.com/v1.jpg',
          effective_policy: 'serialized_strict',
          available_units: 3,
        },
      ],
      error: null,
    });
    const product: OpenAIFeedProduct = {
      id: 'prod-1',
      name: 'Phone',
      description: 'Desc',
      price: 700_000,
      stock: 0,
      has_variants: true,
      variants: [],
    };

    await hydrateOpenAIFeedPublicVariants(
      { rpc } as unknown as SupabaseClient,
      [product]
    );

    expect(product.variants).toEqual([
      {
        id: 'var-1',
        sku: 'SKU-1',
        attributes: { storage: '256GB', dual_sim: 'true' },
        condition: 'new',
        price_override: 750_000,
        stock_quantity: 2,
        primary_image: 'https://cdn.example.com/v1.jpg',
        effective_policy: 'serialized_strict',
        available_units: 3,
      },
    ]);

    const failingSupabase = {
      rpc: vi.fn().mockResolvedValue({
        data: null,
        error: { message: 'rpc offline' },
      }),
    } as unknown as SupabaseClient;
    await expect(
      hydrateOpenAIFeedPublicVariants(failingSupabase, [
        { ...product, variants: [] },
      ])
    ).rejects.toThrow('Failed to fetch OpenAI feed public variants');
  });
});
