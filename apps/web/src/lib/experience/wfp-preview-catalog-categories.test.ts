// @vitest-environment node
import type { SupabaseClient } from '@supabase/supabase-js';
import { describe, expect, it } from 'vitest';
import { stageWfpPreviewCatalogSnapshot } from './wfp-preview-catalog-stage';

const MERCHANT_ID = '11111111-1111-4111-8111-111111111111';

describe('stageWfpPreviewCatalogSnapshot category pagination and secondary category parity', () => {
  it('pages >1,000 categories across PostgREST ranges, attaches secondary product_categories, and orders products by created_at DESC', async () => {
    const allCategories = Array.from({ length: 1_150 }, (_, idx) => ({
      id: `cat-${String(idx).padStart(4, '0')}`,
      slug: `category-${idx}`,
      name: `Category ${idx}`,
      is_active: true,
    }));
    const tailCat = allCategories[1_149];
    const secondaryCat = allCategories[1_120];
    const categoryRanges: [number, number][] = [];

    const mockSupabase = {
      from: (table: string) => {
        if (table === 'products') {
          const q = {
            select: () => q,
            eq: () => q,
            order: () => q,
            range: async (from: number) => ({
              data:
                from === 0
                  ? [
                      {
                        id: 'prod-older',
                        name: 'Older Tail Product',
                        slug: 'older-tail-product',
                        description: 'Description-only keyword sapphire-glass',
                        price: 120_000,
                        images: [],
                        stock: 3,
                        stock_quantity: 3,
                        manage_stock: true,
                        has_variants: false,
                        category_id: tailCat?.id,
                        created_at: '2026-12-01T00:00:00Z',
                        is_parent: true,
                      },
                      {
                        id: 'prod-newer',
                        name: 'Newer Secondary Product',
                        slug: 'newer-secondary-product',
                        description: 'Secondary category assignment only',
                        price: 180_000,
                        images: [],
                        stock: 4,
                        stock_quantity: 4,
                        manage_stock: true,
                        has_variants: false,
                        category_id: null,
                        created_at: '2026-12-08T00:00:00Z',
                        is_parent: true,
                      },
                    ]
                  : [],
              error: null,
            }),
          };
          return q;
        }
        if (table === 'categories') {
          const q = {
            select: () => q,
            eq: () => q,
            order: () => q,
            range: async (from: number, to: number) => {
              categoryRanges.push([from, to]);
              return {
                data: allCategories.slice(from, to + 1),
                error: null,
              };
            },
          };
          return q;
        }
        if (table === 'product_categories') {
          const q = {
            select: () => q,
            in: () => q,
            order: () => q,
            range: async (from: number) => ({
              data:
                from === 0
                  ? [
                      {
                        product_id: 'prod-newer',
                        category_id: secondaryCat?.id,
                      },
                      {
                        product_id: 'prod-older',
                        category_id: secondaryCat?.id,
                      },
                    ]
                  : [],
              error: null,
            }),
          };
          return q;
        }
        const empty = {
          select: () => empty,
          in: () => empty,
          order: () => empty,
          range: async () => ({ data: [], error: null }),
        };
        return empty;
      },
      rpc: async () => ({ data: [], error: null }),
    } as never as SupabaseClient;

    const stored = new Map<string, string>();
    const key = await stageWfpPreviewCatalogSnapshot({
      merchantId: MERCHANT_ID,
      buildDigest: 'c'.repeat(64),
      supabase: mockSupabase,
      putR2Object: async (k, bytes) => {
        stored.set(k, new TextDecoder().decode(bytes));
      },
    });

    expect(categoryRanges).toEqual([
      [0, 499],
      [500, 999],
      [1000, 1499],
    ]);
    const staged = JSON.parse(stored.get(key) ?? '{}') as {
      products: {
        id: string;
        slug: string;
        categorySlug: string;
        categoryName: string;
        categorySlugs?: string[];
        categoryIds?: string[];
      }[];
    };
    expect(staged.products.map((p) => p.id)).toEqual([
      'prod-newer',
      'prod-older',
    ]);
    expect(staged.products[0]).toMatchObject({
      id: 'prod-newer',
      categorySlug: 'category-1120',
      categorySlugs: ['category-1120'],
      categoryIds: ['cat-1120'],
    });
    expect(staged.products[1]).toMatchObject({
      id: 'prod-older',
      categorySlug: 'category-1149',
      categoryName: 'Category 1149',
      categorySlugs: ['category-1149', 'category-1120'],
      categoryIds: ['cat-1149', 'cat-1120'],
    });

    // Second-page category query error fails closed without writing partial R2 catalog objects
    const failingWrites: string[] = [];
    const failingSecondPageSupabase = {
      from: (table: string) => {
        if (table === 'categories') {
          const q = {
            select: () => q,
            eq: () => q,
            order: () => q,
            range: async (from: number, to: number) =>
              from === 0
                ? { data: allCategories.slice(from, to + 1), error: null }
                : { data: null, error: { message: 'page_2_timeout' } },
          };
          return q;
        }
        return mockSupabase.from(table);
      },
      rpc: mockSupabase.rpc,
    } as never as SupabaseClient;

    await expect(
      stageWfpPreviewCatalogSnapshot({
        merchantId: MERCHANT_ID,
        buildDigest: 'd'.repeat(64),
        supabase: failingSecondPageSupabase,
        putR2Object: async (k) => {
          failingWrites.push(k);
        },
      })
    ).rejects.toThrow('WFP_PREVIEW_CATALOG_STAGE_FAILED');
    expect(failingWrites).toEqual([]);
  });
});
