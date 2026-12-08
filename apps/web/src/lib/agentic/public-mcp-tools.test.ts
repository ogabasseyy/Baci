// @vitest-environment node

import type { SupabaseClient } from '@supabase/supabase-js';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { CachedMerchant } from '@/lib/cached-data';
import { executePublicStorefrontMcpTool } from './public-mcp-tools';

const mockSearchStorefrontProducts = vi.fn();

vi.mock('@/lib/storefront-search', () => ({
  searchStorefrontProducts: (...args: unknown[]) =>
    mockSearchStorefrontProducts(...args),
}));

const sampleMerchant = {
  id: '11111111-1111-4111-8111-111111111111',
  business_name: 'Acme Gadgets',
  slug: 'acme',
  custom_domain: 'acme.example',
  is_published: true,
  payout_currency: 'NGN',
  site_tagline: 'Reliable gadgets across Nigeria',
  site_description: 'Phones and laptops with warranty',
  email: 'private-owner@acme.example',
  phone: '+2348000000000',
  support_email: 'support@acme.example',
  support_phone: '+2348012345678',
  business_address: '10 Tech Way, Lagos',
} as CachedMerchant;

function createMockSupabase(options: {
  productsData?: unknown[];
  productsByIds?: (ids: string[]) => unknown[];
  singleProduct?: unknown | null;
  categoriesData?: unknown[];
  productCategoriesData?: unknown[];
  canonicalInventory?: (ids: string[]) => Array<{
    product_id: string;
    projected: {
      inStock: boolean;
      has_variants?: boolean;
      variants?: Record<string, unknown>[];
    };
  }>;
  rpcError?: { message: string } | null;
  error?: { message: string } | null;
}) {
  const inCalls: [string, string[]][] = [];
  const from = vi.fn((table: string) => {
    let lastInCol: string | null = null;
    let lastInIds: string[] | null = null;
    const chain = {
      select: vi.fn().mockReturnThis(),
      eq: vi.fn().mockReturnThis(),
      ilike: vi.fn().mockReturnThis(),
      gte: vi.fn().mockReturnThis(),
      lte: vi.fn().mockReturnThis(),
      in: vi.fn((col: string, vals: string[]) => {
        inCalls.push([col, vals]);
        lastInCol = col;
        lastInIds = vals;
        return chain;
      }),
      order: vi.fn().mockReturnThis(),
      limit: vi.fn(async () => {
        if (table === 'categories') {
          return {
            data: options.categoriesData ?? [],
            error: options.error ?? null,
          };
        }
        if (
          lastInCol === 'product_categories.category_id' &&
          options.productCategoriesData
        ) {
          return {
            data: options.productCategoriesData,
            error: options.error ?? null,
          };
        }
        if (options.productsByIds && lastInIds) {
          return {
            data: options.productsByIds(lastInIds),
            error: options.error ?? null,
          };
        }
        return {
          data: options.productsData ?? [],
          error: options.error ?? null,
        };
      }),
      maybeSingle: vi.fn().mockResolvedValue({
        data: options.singleProduct ?? null,
        error: options.error ?? null,
      }),
    };
    return chain;
  });

  const rpc = vi.fn(
    async (
      fn: string,
      params: { p_merchant_id: string; p_product_ids: string[] }
    ) => {
      if (fn !== 'project_edge_storefront_products') {
        return { data: [], error: null };
      }
      if (options.rpcError) {
        return { data: null, error: options.rpcError };
      }
      if (options.canonicalInventory) {
        return {
          data: options.canonicalInventory(params.p_product_ids),
          error: null,
        };
      }
      return {
        data: params.p_product_ids.map((id) => ({
          product_id: id,
          projected: { inStock: true, has_variants: false, variants: [] },
        })),
        error: null,
      };
    }
  );

  return Object.assign({ from, rpc } as unknown as SupabaseClient, {
    inCalls,
    rpcMock: rpc,
  });
}

describe('executePublicStorefrontMcpTool', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('pages past limit*3 ranked results and matches products assigned via product_categories junction', async () => {
    const pageOneIds = Array.from({ length: 100 }, (_, i) => `acc-${i}`);
    const pageTwoIds = ['junction-laptop-1'];

    mockSearchStorefrontProducts
      .mockResolvedValueOnce({
        count: 101,
        didYouMean: null,
        productIds: pageOneIds,
        query: 'apple',
      })
      .mockResolvedValueOnce({
        count: 101,
        didYouMean: null,
        productIds: pageTwoIds,
        query: 'apple',
      });

    const supabase = createMockSupabase({
      productsByIds: (ids) => {
        if (ids.includes('junction-laptop-1')) {
          return [
            {
              id: 'junction-laptop-1',
              name: 'Apple MacBook Pro M4',
              slug: 'apple-macbook-pro-m4',
              brand: 'Apple',
              category: 'Featured',
              price: 2_800_000,
              condition: 'new',
              stock: 3,
              manage_stock: true,
              images: ['https://cdn.acme.example/mbp.jpg'],
              categories: {
                id: 'cat-feat',
                name: 'Featured',
                slug: 'featured',
              },
              product_categories: [
                {
                  category_id: 'cat-laptops',
                  categories: {
                    id: 'cat-laptops',
                    name: 'Laptops',
                    slug: 'laptops',
                  },
                },
              ],
            },
          ];
        }
        return ids.map((id) => ({
          id,
          name: `Apple Accessory ${id}`,
          slug: id,
          brand: 'Apple',
          category: 'Accessories',
          price: 15_000,
          condition: 'new',
          stock: 5,
          manage_stock: true,
          categories: {
            id: 'cat-acc',
            name: 'Accessories',
            slug: 'accessories',
          },
          product_categories: [],
        }));
      },
    });

    const outcome = await executePublicStorefrontMcpTool({
      args: { query: 'apple', category: 'laptops', limit: 2 },
      baseUrl: 'https://acme.example',
      merchant: sampleMerchant,
      supabase,
      toolName: 'search_products',
    });

    expect(mockSearchStorefrontProducts).toHaveBeenCalledTimes(2);
    expect(mockSearchStorefrontProducts).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({ offset: 100 })
    );
    expect(outcome.ok).toBe(true);
    if (!outcome.ok) return;
    expect(outcome.result.isError).toBeUndefined();
    expect(outcome.result.payload).toMatchObject({
      store: 'Acme Gadgets',
      count: 1,
      products: [
        expect.objectContaining({
          id: 'junction-laptop-1',
          name: 'Apple MacBook Pro M4',
        }),
      ],
    });
  });

  it('bounds ranked category scanning to at most 200 candidates (2 pages) for a non-matching category', async () => {
    mockSearchStorefrontProducts
      .mockResolvedValueOnce({
        count: 10_000,
        didYouMean: null,
        productIds: Array.from({ length: 100 }, (_, i) => `p1-${i}`),
        query: 'phone',
      })
      .mockResolvedValueOnce({
        count: 10_000,
        didYouMean: null,
        productIds: Array.from({ length: 100 }, (_, i) => `p2-${i}`),
        query: 'phone',
      });

    const supabase = createMockSupabase({
      productsByIds: (ids) =>
        ids.map((id) => ({
          id,
          name: `Phone ${id}`,
          slug: id,
          category: 'Smartphones',
          price: 100_000,
          condition: 'new',
          stock: 1,
          manage_stock: true,
          categories: { id: 'c1', name: 'Smartphones', slug: 'smartphones' },
          product_categories: [],
        })),
    });

    const outcome = await executePublicStorefrontMcpTool({
      args: { query: 'phone', category: 'nonexistent-category', limit: 10 },
      baseUrl: 'https://acme.example',
      merchant: sampleMerchant,
      supabase,
      toolName: 'search_products',
    });

    expect(mockSearchStorefrontProducts).toHaveBeenCalledTimes(2);
    expect(outcome).toEqual({
      ok: true,
      result: {
        payload: {
          store: 'Acme Gadgets',
          currency: 'NGN',
          count: 0,
          products: [],
          truncated: true,
          scanned_candidates: 200,
        },
      },
    });
  });

  it('rejects non-UUID product_id or dual product_id+slug before hitting the database', async () => {
    const supabase = createMockSupabase({});
    const badUuid = await executePublicStorefrontMcpTool({
      args: { product_id: 'not-a-valid-uuid' },
      baseUrl: 'https://acme.example',
      merchant: sampleMerchant,
      supabase,
      toolName: 'get_product',
    });

    expect(badUuid.ok).toBe(false);

    const bothIdentifiers = await executePublicStorefrontMcpTool({
      args: {
        product_id: '11111111-1111-4111-8111-111111111111',
        slug: 'macbook-air-m4',
      },
      baseUrl: 'https://acme.example',
      merchant: sampleMerchant,
      supabase,
      toolName: 'get_product',
    });

    expect(bothIdentifiers.ok).toBe(false);
    expect(supabase.from).not.toHaveBeenCalled();
  });

  it('finds junction-assigned products during category browse without a text query', async () => {
    const supabase = createMockSupabase({
      categoriesData: [{ id: 'cat-laptops', name: 'Laptops', slug: 'laptops' }],
      productCategoriesData: [
        {
          id: 'junction-prod-1',
          name: 'ThinkPad X1 Carbon',
          slug: 'thinkpad-x1-carbon',
          brand: 'Lenovo',
          category: 'Featured',
          price: 1_750_000,
          condition: 'new',
          stock: 2,
          manage_stock: true,
          created_at: '2026-12-01T00:00:00Z',
          categories: { name: 'Laptops', slug: 'laptops' },
        },
      ],
      productsByIds: () => [],
    });

    const outcome = await executePublicStorefrontMcpTool({
      args: { category: 'laptops', limit: 5 },
      baseUrl: 'https://acme.example',
      merchant: sampleMerchant,
      supabase,
      toolName: 'search_products',
    });

    expect(outcome.ok).toBe(true);
    if (!outcome.ok) return;
    expect(outcome.result.payload).toMatchObject({
      count: 1,
      products: [expect.objectContaining({ id: 'junction-prod-1' })],
    });
  });

  it('returns safe error without leaking internals when search RPC throws', async () => {
    mockSearchStorefrontProducts.mockRejectedValueOnce(
      new Error('sensitive postgres stack detail')
    );
    const supabase = createMockSupabase({});

    const outcome = await executePublicStorefrontMcpTool({
      args: { query: 'laptop' },
      baseUrl: 'https://acme.example',
      merchant: sampleMerchant,
      supabase,
      toolName: 'search_products',
    });

    expect(outcome).toEqual({
      ok: true,
      result: {
        isError: true,
        payload: { error: 'Product search failed' },
      },
    });
  });

  it('looks up a single active product by slug and reports not found cleanly', async () => {
    const supabaseFound = createMockSupabase({
      singleProduct: {
        id: 'prod-9',
        name: 'MacBook Air M4',
        slug: 'macbook-air-m4',
        description: '13-inch laptop',
        brand: 'Apple',
        category: 'Laptops',
        price: 1_900_000,
        condition: 'new',
        stock: 2,
        manage_stock: true,
        images: ['https://cdn.acme.example/mba.jpg'],
        categories: { name: 'Laptops', slug: 'laptops' },
      },
    });

    const found = await executePublicStorefrontMcpTool({
      args: { slug: 'macbook-air-m4' },
      baseUrl: 'https://acme.example',
      merchant: sampleMerchant,
      supabase: supabaseFound,
      toolName: 'get_product',
    });

    expect(found.ok).toBe(true);
    if (found.ok) {
      expect(found.result.payload).toMatchObject({
        product: expect.objectContaining({
          id: 'prod-9',
          description: '13-inch laptop',
          url: 'https://acme.example/laptops/macbook-air-m4',
        }),
      });
    }

    const notFound = await executePublicStorefrontMcpTool({
      args: { slug: 'does-not-exist' },
      baseUrl: 'https://acme.example',
      merchant: sampleMerchant,
      supabase: createMockSupabase({ singleProduct: null }),
      toolName: 'get_product',
    });

    expect(notFound).toEqual({
      ok: true,
      result: {
        isError: true,
        payload: { error: 'Product not found' },
      },
    });
  });

  it('lists active categories with canonical URLs', async () => {
    const supabase = createMockSupabase({
      categoriesData: [
        {
          id: 'cat-1',
          name: 'Smartphones',
          slug: 'smartphones',
          parent_id: null,
        },
        { id: 'cat-2', name: 'Laptops', slug: 'laptops', parent_id: null },
      ],
    });

    const outcome = await executePublicStorefrontMcpTool({
      args: { limit: 10 },
      baseUrl: 'https://acme.example',
      merchant: sampleMerchant,
      supabase,
      toolName: 'browse_categories',
    });

    expect(outcome.ok).toBe(true);
    if (outcome.ok) {
      expect(outcome.result.payload).toEqual({
        store: 'Acme Gadgets',
        count: 2,
        categories: [
          {
            id: 'cat-1',
            name: 'Smartphones',
            slug: 'smartphones',
            parent_id: null,
            url: 'https://acme.example/smartphones',
          },
          {
            id: 'cat-2',
            name: 'Laptops',
            slug: 'laptops',
            parent_id: null,
            url: 'https://acme.example/laptops',
          },
        ],
      });
    }
  });

  it('returns public store info without leaking private owner email or phone', async () => {
    const supabase = createMockSupabase({});
    const outcome = await executePublicStorefrontMcpTool({
      args: {},
      baseUrl: 'https://acme.example',
      merchant: sampleMerchant,
      supabase,
      toolName: 'get_store_info',
    });

    expect(outcome.ok).toBe(true);
    if (!outcome.ok) return;
    const serialized = JSON.stringify(outcome.result.payload);
    expect(serialized).toContain('support@acme.example');
    expect(serialized).toContain('+2348012345678');
    expect(serialized).not.toContain('private-owner@acme.example');
    expect(serialized).not.toContain('+2348000000000');
  });

  it('uses canonical project_edge_storefront_products inventory for variant and serialized products and fails closed on RPC error', async () => {
    const variantSupabase = createMockSupabase({
      singleProduct: {
        id: 'prod-variant',
        name: 'iPhone 16 Pro',
        slug: 'iphone-16-pro',
        description: 'Flagship phone',
        brand: 'Apple',
        category: 'Smartphones',
        price: 1_500_000,
        condition: 'new',
        stock: 0,
        stock_quantity: 0,
        manage_stock: true,
        has_variants: true,
        categories: { name: 'Smartphones', slug: 'smartphones' },
      },
      canonicalInventory: () => [
        {
          product_id: 'prod-variant',
          projected: {
            inStock: true,
            has_variants: true,
            variants: [
              {
                id: 'var-256',
                label: '256GB / Black',
                price: 1_500_000,
                inStock: true,
                storage: '256GB',
                color: 'Black',
              },
            ],
          },
        },
      ],
    });

    const variantOutcome = await executePublicStorefrontMcpTool({
      args: { slug: 'iphone-16-pro' },
      baseUrl: 'https://acme.example',
      merchant: sampleMerchant,
      supabase: variantSupabase,
      toolName: 'get_product',
    });
    expect(variantSupabase.rpcMock).toHaveBeenCalledWith(
      'project_edge_storefront_products',
      {
        p_merchant_id: sampleMerchant.id,
        p_product_ids: ['prod-variant'],
      }
    );
    expect(variantOutcome.ok).toBe(true);
    if (variantOutcome.ok) {
      expect(variantOutcome.result.payload).toMatchObject({
        product: {
          id: 'prod-variant',
          has_variants: true,
          availability: {
            availability: 'in_stock',
            is_purchasable: true,
          },
          variants: [
            expect.objectContaining({
              id: 'var-256',
              label: '256GB / Black',
              in_stock: true,
            }),
          ],
        },
      });
    }

    const soldOutSerializedSupabase = createMockSupabase({
      productsData: [
        {
          id: 'prod-serialized',
          name: 'Serialized MacBook',
          slug: 'serialized-macbook',
          price: 2_000_000,
          stock: 5,
          stock_quantity: 5,
          manage_stock: true,
          categories: { name: 'Laptops', slug: 'laptops' },
        },
      ],
      canonicalInventory: () => [
        {
          product_id: 'prod-serialized',
          projected: { inStock: false, has_variants: false, variants: [] },
        },
      ],
    });
    const serializedOutcome = await executePublicStorefrontMcpTool({
      args: { limit: 5 },
      baseUrl: 'https://acme.example',
      merchant: sampleMerchant,
      supabase: soldOutSerializedSupabase,
      toolName: 'search_products',
    });
    expect(serializedOutcome.ok).toBe(true);
    if (serializedOutcome.ok) {
      expect(serializedOutcome.result.payload).toMatchObject({
        count: 1,
        products: [
          expect.objectContaining({
            id: 'prod-serialized',
            availability: {
              availability: 'out_of_stock',
              is_purchasable: false,
            },
          }),
        ],
      });
    }

    const failedRpcSupabase = createMockSupabase({
      singleProduct: {
        id: 'prod-err',
        name: 'Failed Product',
        slug: 'failed-product',
        price: 100_000,
      },
      rpcError: { message: 'rpc failed' },
    });
    const failedOutcome = await executePublicStorefrontMcpTool({
      args: { slug: 'failed-product' },
      baseUrl: 'https://acme.example',
      merchant: sampleMerchant,
      supabase: failedRpcSupabase,
      toolName: 'get_product',
    });
    expect(failedOutcome).toEqual({
      ok: true,
      result: {
        isError: true,
        payload: { error: 'Product lookup failed' },
      },
    });
  });

  it('expands condition families (used/uk_used and open_box/refurbished) on keyword-less browse', async () => {
    const usedSupabase = createMockSupabase({ productsData: [] });
    await executePublicStorefrontMcpTool({
      args: { condition: 'used', limit: 5 },
      baseUrl: 'https://acme.example',
      merchant: sampleMerchant,
      supabase: usedSupabase,
      toolName: 'search_products',
    });
    expect(usedSupabase.inCalls).toContainEqual([
      'condition',
      ['used', 'uk_used'],
    ]);

    const openBoxSupabase = createMockSupabase({ productsData: [] });
    await executePublicStorefrontMcpTool({
      args: { condition: 'open_box', limit: 5 },
      baseUrl: 'https://acme.example',
      merchant: sampleMerchant,
      supabase: openBoxSupabase,
      toolName: 'search_products',
    });
    expect(openBoxSupabase.inCalls).toContainEqual([
      'condition',
      ['open_box', 'refurbished'],
    ]);
  });

  it('emits truncated and scanned_candidates when a category-filtered scan hits the 200-candidate cap even if limit is filled', async () => {
    mockSearchStorefrontProducts
      .mockResolvedValueOnce({
        count: 500,
        didYouMean: null,
        productIds: Array.from({ length: 100 }, (_, i) => `p1-${i}`),
        query: 'apple',
      })
      .mockResolvedValueOnce({
        count: 500,
        didYouMean: null,
        productIds: Array.from({ length: 100 }, (_, i) => `p2-${i}`),
        query: 'apple',
      });

    const supabase = createMockSupabase({
      productsByIds: (ids) =>
        ids.map((id) => ({
          id,
          name: `Apple ${id}`,
          slug: id,
          category: id === 'p2-0' ? 'Laptops' : 'Accessories',
          price: 100_000,
          categories:
            id === 'p2-0'
              ? { id: 'c-lap', name: 'Laptops', slug: 'laptops' }
              : { id: 'c-acc', name: 'Accessories', slug: 'accessories' },
          product_categories: [],
        })),
    });

    const outcome = await executePublicStorefrontMcpTool({
      args: { query: 'apple', category: 'laptops', limit: 1 },
      baseUrl: 'https://acme.example',
      merchant: sampleMerchant,
      supabase,
      toolName: 'search_products',
    });

    expect(outcome.ok).toBe(true);
    if (!outcome.ok) return;
    expect(outcome.result.payload).toMatchObject({
      count: 1,
      truncated: true,
      scanned_candidates: 200,
    });
  });
});
