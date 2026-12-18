// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import { enrichUnpublishedOwnerDraftProducts } from './worker-preview-unpublished';
import { loadDraftVariantRows } from './worker-preview-unpublished-variants';

describe('unpublished owner-draft variant batches', () => {
  it('does not launch another RPC after the preview aborts during a capped read', async () => {
    const controller = new AbortController();
    const rpc = vi.fn(async () => {
      controller.abort();
      return { data: Array.from({ length: 1000 }), error: null };
    });

    await expect(
      loadDraftVariantRows(
        { rpc },
        ['prod-1', 'prod-2'],
        Date.now() + 1000,
        controller.signal
      )
    ).resolves.toBeNull();
    expect(rpc).toHaveBeenCalledExactlyOnceWith(
      'get_storefront_product_variants',
      { p_product_ids: ['prod-1', 'prod-2'] }
    );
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
});
