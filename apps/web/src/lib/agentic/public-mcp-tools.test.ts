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
  singleProduct?: unknown | null;
  categoriesData?: unknown[];
  error?: { message: string } | null;
}) {
  const from = vi.fn((table: string) => {
    const chain = {
      select: vi.fn().mockReturnThis(),
      eq: vi.fn().mockReturnThis(),
      ilike: vi.fn().mockReturnThis(),
      gte: vi.fn().mockReturnThis(),
      lte: vi.fn().mockReturnThis(),
      in: vi.fn().mockReturnThis(),
      order: vi.fn().mockReturnThis(),
      limit: vi.fn().mockResolvedValue({
        data:
          table === 'categories'
            ? (options.categoriesData ?? [])
            : (options.productsData ?? []),
        error: options.error ?? null,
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

  it('searches products via ranked RPC and filters by category when both query and category are supplied', async () => {
    mockSearchStorefrontProducts.mockResolvedValueOnce({
      count: 2,
      didYouMean: null,
      productIds: ['prod-2', 'prod-1'],
      query: 'iphone',
    });

    const supabase = createMockSupabase({
      productsData: [
        {
          id: 'prod-1',
          name: 'iPhone Case',
          slug: 'iphone-case',
          brand: 'Apple',
          category: 'Accessories',
          price: 15_000,
          condition: 'new',
          stock: 10,
          manage_stock: true,
          images: ['https://cdn.acme.example/case.jpg'],
          categories: { name: 'Accessories', slug: 'accessories' },
        },
        {
          id: 'prod-2',
          name: 'iPhone 16 Pro',
          slug: 'iphone-16-pro',
          brand: 'Apple',
          category: 'Smartphones',
          price: 1_450_000,
          condition: 'new',
          stock: 4,
          manage_stock: true,
          images: ['https://cdn.acme.example/iphone16.jpg'],
          categories: { name: 'Smartphones', slug: 'smartphones' },
        },
      ],
    });

    const outcome = await executePublicStorefrontMcpTool({
      args: { query: 'iphone', category: 'smartphones', limit: 5 },
      baseUrl: 'https://acme.example',
      merchant: sampleMerchant,
      supabase,
      toolName: 'search_products',
    });

    expect(outcome.ok).toBe(true);
    if (!outcome.ok) return;
    expect(outcome.result.isError).toBeUndefined();
    expect(outcome.result.payload).toMatchObject({
      store: 'Acme Gadgets',
      currency: 'NGN',
      count: 1,
      products: [
        expect.objectContaining({
          id: 'prod-2',
          name: 'iPhone 16 Pro',
          price: 1_450_000,
          url: 'https://acme.example/smartphones/iphone-16-pro',
        }),
      ],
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
