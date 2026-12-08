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
  error?: { message: string } | null;
}) {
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

  return { from } as unknown as SupabaseClient;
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
});
