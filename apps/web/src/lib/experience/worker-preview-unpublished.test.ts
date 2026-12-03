// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { enrichUnpublishedOwnerDraftProducts } from './worker-preview-unpublished';

describe('worker-preview-unpublished', () => {
  it('enriches active owner-draft parent products with canonical variant labels and serialized inventory policies', async () => {
    const byId = new Map<string, Record<string, unknown>>([
      [
        'prod-var',
        {
          id: 'prod-var',
          image: { assetId: 'old-black-phone', alt: 'Old Black Phone' },
          imageUrl: 'https://preview.test/resource/old-black-phone',
        },
      ],
    ]);
    const mockSupabase = {
      from: () => {
        const q = {
          select: () => q,
          eq: () => q,
          order: () => q,
          range: async () => ({
            data: [
              {
                id: 'prod-var',
                name: 'Draft Variant Phone',
                slug: 'draft-var-phone',
                price: 600_000,
                images: [
                  {
                    url: 'https://cdn.example.com/draft-var-phone.webp',
                    alt: 'Draft Variant Phone Hero',
                  },
                ],
                manage_stock: true,
                has_variants: true,
                is_parent: true,
                parent_product_id: null,
              },
              {
                id: 'prod-serial',
                name: 'Draft Serialized Laptop',
                slug: 'draft-serial-laptop',
                price: 1_100_000,
                images: ['https://cdn.example.com/draft-serial-laptop.webp'],
                manage_stock: true,
                has_variants: false,
                stock_quantity: 5,
                inventory_tracking_policy: 'serialized_strict',
                is_parent: false,
                parent_product_id: null,
              },
            ],
            error: null,
          }),
        };
        return q;
      },
      rpc: async (fn: string) => {
        if (fn === 'get_storefront_product_variants') {
          return {
            data: [
              {
                id: 'v1',
                product_id: 'prod-var',
                price_override: 620_000,
                stock_quantity: 3,
                effective_policy: null,
                available_units: 0,
                attributes: { storage: '256GB', color: 'Black' },
                sku: 'DV-256-BLK',
              },
            ],
            error: null,
          };
        }
        return {
          data: [
            {
              product_id: 'prod-serial',
              effective_policy: 'serialized_strict',
              available_units: 0,
            },
          ],
          error: null,
        };
      },
    };

    const res = await enrichUnpublishedOwnerDraftProducts({
      merchantId: '11111111-1111-4111-8111-111111111111',
      byId,
      currency: 'USD',
      assetEntries: {
        'old-black-phone': 'https://preview.test/resource/old-black-phone',
      },
      supabase: mockSupabase,
      deadlineAt: Date.now() + 5_000,
    });
    expect(res.complete).toBe(true);
    expect(byId.get('prod-var')).toMatchObject({
      currency: 'USD',
      image: null,
      imageUrl: 'https://cdn.example.com/draft-var-phone.webp',
      imageAlt: 'Draft Variant Phone Hero',
      available: true,
      requiresVariant: true,
      variants: [
        expect.objectContaining({
          id: 'v1',
          label: 'Black / 256GB',
          priceNgn: 620_000,
          available: true,
        }),
      ],
    });
    // serialized_strict with 0 available_units overrides scalar stock_quantity=5 to false
    expect(byId.get('prod-serial')).toMatchObject({
      available: false,
      imageUrl: 'https://cdn.example.com/draft-serial-laptop.webp',
      imageAlt: 'Draft Serialized Laptop',
    });
  });

  it('enriches retained variant-bearing products before returning incomplete at the 512-product snapshot cap', async () => {
    const byId = new Map<string, Record<string, unknown>>();
    for (let i = 0; i < 511; i++) {
      byId.set(`seed-${i}`, { id: `seed-${i}`, available: true });
    }
    const mockSupabase = {
      from: () => {
        const q = {
          select: () => q,
          eq: () => q,
          order: () => q,
          range: async () => ({
            data: [
              {
                id: 'prod-512',
                name: 'Capped Variant Tablet',
                slug: 'capped-variant-tablet',
                price: 450_000,
                manage_stock: true,
                has_variants: true,
                is_parent: true,
                parent_product_id: null,
              },
              {
                id: 'prod-513-overflow',
                name: 'Overflow Item',
                slug: 'overflow-item',
                price: 100_000,
                manage_stock: false,
                has_variants: false,
                is_parent: false,
                parent_product_id: null,
              },
            ],
            error: null,
          }),
        };
        return q;
      },
      rpc: async (fn: string) => {
        if (fn === 'get_storefront_product_variants') {
          return {
            data: [
              {
                id: 'v-512',
                product_id: 'prod-512',
                price_override: 460_000,
                stock_quantity: 4,
                effective_policy: null,
                available_units: 0,
                attributes: { storage: '128GB' },
              },
            ],
            error: null,
          };
        }
        return { data: [], error: null };
      },
    };

    const res = await enrichUnpublishedOwnerDraftProducts({
      merchantId: '11111111-1111-4111-8111-111111111111',
      byId,
      currency: 'NGN',
      supabase: mockSupabase,
      deadlineAt: Date.now() + 5_000,
    });
    expect(res.complete).toBe(false);
    expect(byId.size).toBe(512);
    expect(byId.has('prod-513-overflow')).toBe(false);
    expect(byId.get('prod-512')).toMatchObject({
      available: true,
      inStock: true,
      requiresVariant: true,
      variants: [expect.objectContaining({ id: 'v-512', available: true })],
    });

    // Exactly 512 products with an exhausted page and zero skipped unseen rows is complete
    const exact512 = new Map<string, Record<string, unknown>>();
    for (let i = 0; i < 511; i++) {
      exact512.set(`seed-${i}`, { id: `seed-${i}`, available: true });
    }
    const exactRes = await enrichUnpublishedOwnerDraftProducts({
      merchantId: '11111111-1111-4111-8111-111111111111',
      byId: exact512,
      currency: 'NGN',
      supabase: {
        ...mockSupabase,
        from: () => {
          const q = {
            select: () => q,
            eq: () => q,
            order: () => q,
            range: async () => ({
              data: [
                {
                  id: 'prod-512',
                  name: 'Capped Variant Tablet',
                  slug: 'capped-variant-tablet',
                  price: 450_000,
                  manage_stock: true,
                  has_variants: true,
                  is_parent: true,
                  parent_product_id: null,
                },
              ],
              error: null,
            }),
          };
          return q;
        },
      },
      deadlineAt: Date.now() + 5_000,
    });
    expect(exactRes.complete).toBe(true);
    expect(exact512.size).toBe(512);
  });
});
