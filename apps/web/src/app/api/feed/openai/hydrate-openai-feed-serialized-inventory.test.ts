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

function createSimpleProduct(
  overrides: Partial<OpenAIFeedProduct> = {}
): OpenAIFeedProduct {
  return {
    id: 'prod-anchor-off',
    name: 'iPhone 15',
    description: 'Simple product',
    status: 'active',
    slug: 'iphone-15',
    price: 900_000,
    stock: 0,
    stock_quantity: 0,
    manage_stock: false,
    has_variants: false,
    inventory_tracking_policy: 'serialized_strict',
    images: ['https://cdn.example.com/iphone-15.jpg'],
    variants: [],
    ...overrides,
  };
}

describe('hydrateOpenAIFeedSerializedInventory', () => {
  it('resolves simple unmanaged products whose anchor overrides serialized_strict to off as in_stock', async () => {
    const rpc = vi.fn((name: string) =>
      name === 'storefront_search_merchant_is_visible'
        ? Promise.resolve({ data: true, error: null })
        : Promise.resolve({ data: [], error: null })
    );
    const supabase = { rpc } as unknown as SupabaseClient;
    const product = createSimpleProduct();

    await hydrateOpenAIFeedSerializedInventory(supabase, 'merchant-1', [
      product,
    ]);

    expect(rpc).toHaveBeenCalledWith(
      'get_mcp_search_serialized_anchor_policies',
      {
        p_product_ids: ['prod-anchor-off'],
        p_merchant_id: 'merchant-1',
      }
    );
    expect(product.effective_policy).toBe('off');

    const [line] = generateCurrentOpenAIProductFeed(
      [product],
      merchant,
      'https://ogabassey.com'
    );
    const parsed = JSON.parse(line ?? '{}') as CurrentOpenAIFeedItem;
    expect(parsed.variants[0]?.availability).toEqual({
      available: true,
      status: 'in_stock',
      quantity: null,
    });
  });

  it('hydrates simple serialized_strict anchor unit counts even when parent policy is off', async () => {
    const rpc = vi.fn().mockResolvedValue({
      data: [
        {
          product_id: 'PROD-STRICT-ANCHOR',
          effective_policy: 'serialized_strict',
          available_units: 0,
        },
        {
          product_id: 'prod-stocked-anchor',
          effective_policy: 'serialized_strict',
          available_units: 3,
        },
      ],
      error: null,
    });
    const supabase = { rpc } as unknown as SupabaseClient;
    const depleted = createSimpleProduct({
      id: 'prod-strict-anchor',
      inventory_tracking_policy: 'off',
      manage_stock: false,
      stock: 5,
      stock_quantity: 5,
    });
    const stocked = createSimpleProduct({
      id: 'prod-stocked-anchor',
      inventory_tracking_policy: 'serialized_strict',
      manage_stock: false,
      stock: 0,
      stock_quantity: 0,
    });

    await hydrateOpenAIFeedSerializedInventory(supabase, 'merchant-1', [
      depleted,
      stocked,
    ]);

    const lines = generateCurrentOpenAIProductFeed(
      [depleted, stocked],
      merchant,
      'https://ogabassey.com'
    ).map((line) => JSON.parse(line) as CurrentOpenAIFeedItem);

    expect(lines[0]).toMatchObject({
      id: 'prod-stocked-anchor',
      variants: [
        expect.objectContaining({
          availability: { available: true, status: 'in_stock', quantity: 3 },
        }),
      ],
    });
    expect(lines[1]).toMatchObject({
      id: 'prod-strict-anchor',
      variants: [
        expect.objectContaining({
          availability: {
            available: false,
            status: 'out_of_stock',
            quantity: 0,
          },
        }),
      ],
    });
  });

  it('hydrates public serialized variant counts for variant-based products', async () => {
    const rpc = vi.fn().mockReturnValue({
      overrideTypes: () => ({
        retry: () =>
          Promise.resolve({
            data: [
              {
                product_id: 'prod-variants',
                variant_id: 'var-strict-0',
                public_available_units: 0,
              },
              {
                product_id: 'prod-variants',
                variant_id: 'var-strict-2',
                public_available_units: 2,
              },
            ],
            error: null,
          }),
      }),
    });
    const supabase = { rpc } as unknown as SupabaseClient;
    const variantProduct = createSimpleProduct({
      id: 'prod-variants',
      has_variants: true,
      inventory_tracking_policy: 'serialized_strict',
      variants: [
        {
          id: 'var-strict-0',
          sku: 'SKU-0',
          attributes: { storage: '128GB' },
          stock_quantity: 4,
        },
        {
          id: 'var-strict-2',
          sku: 'SKU-2',
          attributes: { storage: '256GB' },
          stock_quantity: 0,
        },
        {
          id: 'var-off',
          sku: 'SKU-OFF',
          attributes: { storage: '512GB' },
          stock_quantity: 0,
          inventory_tracking_policy: 'off',
        },
      ],
    });

    await hydrateOpenAIFeedSerializedInventory(supabase, 'merchant-1', [
      variantProduct,
    ]);

    const [line] = generateCurrentOpenAIProductFeed(
      [variantProduct],
      merchant,
      'https://ogabassey.com'
    );
    const parsed = JSON.parse(line ?? '{}') as CurrentOpenAIFeedItem;
    expect(parsed.variants.map((v) => [v.id, v.availability])).toEqual([
      ['SKU-0', { available: false, status: 'out_of_stock', quantity: 0 }],
      ['SKU-2', { available: true, status: 'in_stock', quantity: 2 }],
      ['SKU-OFF', { available: true, status: 'in_stock', quantity: null }],
    ]);
  });

  it('throws when the anchor policy RPC fails so broken availability is not cached', async () => {
    const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const rpc = vi.fn().mockResolvedValue({
      data: null,
      error: { message: 'rpc failed' },
    });
    const supabase = { rpc } as unknown as SupabaseClient;

    await expect(
      hydrateOpenAIFeedSerializedInventory(supabase, 'merchant-1', [
        createSimpleProduct(),
      ])
    ).rejects.toThrow('Failed to fetch serialized anchor policies');
    consoleSpy.mockRestore();
  });

  it('paginates serialized variant count pages beyond 1,000 rows before defaulting omitted variants to zero', async () => {
    const pageZero = Array.from({ length: 1000 }, (_, index) => ({
      product_id: 'prod-many',
      variant_id: `var-${index}`,
      public_available_units: 1,
    }));
    const pageOne = [
      {
        product_id: 'prod-many',
        variant_id: 'var-1000',
        public_available_units: 4,
      },
    ];
    const rangeCalls: [number, number][] = [];
    const builder = {
      order: () => builder,
      range: (from: number, to: number) => {
        rangeCalls.push([from, to]);
        const data = from === 0 ? pageZero : pageOne;
        return {
          overrideTypes: () => ({
            retry: () => Promise.resolve({ data, error: null }),
          }),
        };
      },
    };
    const supabase = {
      rpc: vi.fn(() => builder),
    } as unknown as SupabaseClient;
    const product = createSimpleProduct({
      id: 'prod-many',
      has_variants: true,
      inventory_tracking_policy: 'serialized_strict',
      variants: [
        { id: 'var-0', sku: 'S0', attributes: {}, stock_quantity: 0 },
        { id: 'var-1000', sku: 'S1000', attributes: {}, stock_quantity: 0 },
      ],
    });

    await hydrateOpenAIFeedSerializedInventory(supabase, 'merchant-1', [
      product,
    ]);

    expect(rangeCalls).toEqual([
      [0, 999],
      [1000, 1999],
    ]);
    expect(product.variants?.[0]?.available_units).toBe(1);
    expect(product.variants?.[1]?.available_units).toBe(4);
  });

  it('preserves parent continue policy on variants with zero scalar stock instead of collapsing to off', async () => {
    const supabase = { rpc: vi.fn() } as unknown as SupabaseClient;
    const product = createSimpleProduct({
      id: 'prod-continue-variants',
      has_variants: true,
      manage_stock: true,
      inventory_tracking_policy: 'continue',
      variants: [
        { id: 'var-cont-0', sku: 'C0', attributes: {}, stock_quantity: 0 },
      ],
    });

    await hydrateOpenAIFeedSerializedInventory(supabase, 'merchant-1', [
      product,
    ]);

    expect(product.variants?.[0]?.effective_policy).toBeUndefined();
    const [line] = generateCurrentOpenAIProductFeed(
      [product],
      merchant,
      'https://ogabassey.com'
    );
    const parsed = JSON.parse(line ?? '{}') as CurrentOpenAIFeedItem;
    expect(parsed.variants[0]?.availability).toEqual({
      available: true,
      status: 'in_stock',
      quantity: null,
    });
  });
});
