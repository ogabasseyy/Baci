// @vitest-environment node
import type { SupabaseClient } from '@supabase/supabase-js';
import { describe, expect, it } from 'vitest';
import { stageWfpPreviewCatalogSnapshot } from './wfp-preview-catalog-stage';

const MERCHANT_ID = '11111111-1111-4111-8111-111111111111';
const PRODUCT_ID = '22222222-2222-4222-8222-222222222222';
const CAT_ID = '33333333-3333-4333-8333-333333333333';

describe('stageWfpPreviewCatalogSnapshot', () => {
  it('stages RLS-scoped unpublished merchant products and categories into private R2', async () => {
    const stored = new Map<string, string>();
    const mockSupabase = {
      from: (table: string) => {
        if (table === 'products') {
          const q = {
            select: () => q,
            eq: () => q,
            order: () => q,
            range: async () => ({
              data: [
                {
                  id: PRODUCT_ID,
                  name: 'Draft Orbit Phone',
                  slug: 'draft-orbit-phone',
                  sku: 'DRF-1',
                  brand: 'Orbit',
                  condition: 'new',
                  price: 450_000,
                  images: ['https://cdn.usebaci.com/p1.webp'],
                  stock: 5,
                  stock_quantity: 5,
                  manage_stock: true,
                  has_variants: false,
                  category_id: CAT_ID,
                  is_parent: true,
                },
              ],
              error: null,
            }),
          };
          return q;
        }
        if (table === 'categories') {
          const q = {
            select: () => q,
            eq: async () => ({
              data: [
                {
                  id: CAT_ID,
                  slug: 'phones',
                  name: 'Phones',
                  is_active: true,
                },
              ],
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

    const digest = 'f'.repeat(64);
    const key = await stageWfpPreviewCatalogSnapshot({
      merchantId: MERCHANT_ID,
      buildDigest: digest,
      supabase: mockSupabase,
      putR2Object: async (k, bytes) => {
        stored.set(k, new TextDecoder().decode(bytes));
      },
    });

    expect(key).toBe(`releases/${MERCHANT_ID}/previews/${digest}/catalog.json`);
    const parsed = JSON.parse(stored.get(key) ?? '{}') as {
      products: Array<{ slug: string; categorySlug: string }>;
    };
    expect(parsed.products).toHaveLength(1);
    expect(parsed.products[0]).toMatchObject({
      slug: 'draft-orbit-phone',
      categorySlug: 'phones',
    });
  });
});
