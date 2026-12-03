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

  it.each([
    false,
    true,
  ])('isolates capped variant results and enriches later batches (singleton capped: %s)', async (singletonCapped) => {
    const byId = new Map<string, Record<string, unknown>>();
    const products = Array.from({ length: 52 }, (_, index) => ({
      id: `p-${index}`,
      name: `Draft product ${index}`,
      price: 100,
      manage_stock: true,
      has_variants: index !== 51,
      inventory_tracking_policy: 'serialized_strict',
    }));
    const db = {
      from: () => {
        const query = {
          select: () => query,
          eq: () => query,
          order: () => query,
          range: async () => ({ data: products, error: null }),
        };
        return query;
      },
      rpc: async (fn: string, args: { p_product_ids: string[] }) => {
        if (fn === 'get_storefront_product_base_inventory') {
          return {
            data: [{ product_id: 'p-51', available_units: 1 }],
            error: null,
          };
        }
        return {
          data: args.p_product_ids
            .flatMap((id) =>
              id === 'p-51'
                ? []
                : Array.from(
                    { length: singletonCapped && id === 'p-0' ? 1000 : 20 },
                    (_, n) => ({
                      id: `${id}-v-${n}`,
                      product_id: id,
                      stock_quantity: 1,
                    })
                  )
            )
            .slice(0, 1000),
          error: null,
        };
      },
    };

    await expect(
      enrichUnpublishedOwnerDraftProducts({
        merchantId: 'draft-merchant',
        byId,
        supabase: db,
        deadlineAt: Date.now() + 1000,
      })
    ).resolves.toEqual({ complete: !singletonCapped });
    expect(byId.get('p-0')?.variants).toHaveLength(singletonCapped ? 0 : 20);
    for (const id of ['p-1', 'p-49', 'p-50']) {
      expect(byId.get(id)?.available).toBe(true);
      expect(byId.get(id)?.variants).toHaveLength(20);
    }
    expect(byId.get('p-51')?.available).toBe(true);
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
