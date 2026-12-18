import { describe, expect, it, vi } from 'vitest';
import {
  counts,
  hydrate,
  load,
  poolResponse,
  query,
  readPool,
  readRpc,
  rows,
  rpcPoolResponse,
  setupBrandInventoryTest,
} from './brand-authority-inventory-budget.test-support';

describe('brand authority inventory stock projection', () => {
  setupBrandInventoryTest();

  it('completes a single-round-trip RPC brand read without extra stock hydration calls', async () => {
    vi.useFakeTimers();
    readRpc.mockImplementationOnce(
      () =>
        new Promise((resolve) =>
          setTimeout(
            () =>
              resolve(
                rpcPoolResponse([
                  {
                    ...rows[0],
                    has_variants: false,
                    inventory_tracking_policy: 'serialized_strict',
                    serialized_stock_hydrated: true,
                  },
                ])
              ),
            600
          )
        )
    );
    hydrate.mockImplementationOnce(() => new Promise(() => {}));

    await Promise.all([
      expect(load()).resolves.toMatchObject({
        products: [
          expect.objectContaining({
            id: rows[0].id,
            inventory_tracking_policy: 'serialized_strict',
          }),
        ],
      }),
      vi.advanceTimersByTimeAsync(1000),
    ]);
    expect(hydrate).not.toHaveBeenCalled();
    expect(counts).not.toHaveBeenCalled();
  });

  it('hydrates simple serialized products from their projected anchors in fallback mode', async () => {
    readRpc.mockResolvedValueOnce({
      data: null,
      error: { code: 'PGRST202', message: 'missing function' },
    });
    const strict = {
      ...rows[0],
      id: 'strict',
      inventory_tracking_policy: 'serialized_then_unlimited',
      inventory_anchor: [{ inventory_tracking_policy: 'serialized_strict' }],
    };
    const unlimited = {
      ...rows[0],
      id: 'unlimited',
      category: null,
      product_categories: [{ categories: { slug: 'smartphones' } }],
      inventory_tracking_policy: 'serialized_then_unlimited',
    };
    const variant = { ...strict, id: 'variant', has_variants: true };
    const wrong = { ...strict, id: 'wrong', category: 'Laptops' };
    readPool.mockResolvedValueOnce(
      poolResponse([strict, unlimited, variant, wrong])
    );
    counts.mockResolvedValueOnce([
      { product_id: 'strict', variant_id: null, public_available_units: 2 },
    ]);
    expect((await load()).products).toEqual([
      expect.objectContaining({ id: 'strict', stock: 2, manage_stock: true }),
      expect.objectContaining({
        id: 'unlimited',
        stock: 9999,
        manage_stock: false,
      }),
      expect.objectContaining({ id: 'variant', stock: 3 }),
    ]);
    expect(query.eq).toHaveBeenCalledWith(
      'store.pool.inventory_anchor.merchant_id',
      'merchant-1'
    );
    expect(query.eq).toHaveBeenCalledWith(
      'store.pool.inventory_anchor.is_inventory_anchor',
      true
    );
    expect(counts).toHaveBeenCalledExactlyOnceWith(
      expect.anything(),
      'merchant-1',
      ['strict', 'unlimited']
    );
  });

  it('preserves root stock for variant-bearing products even when product-level policy is serialized_strict', async () => {
    readRpc.mockResolvedValueOnce(
      rpcPoolResponse([
        {
          ...rows[0],
          id: 'variant-strict',
          has_variants: true,
          stock: 6,
          stock_quantity: 6,
          manage_stock: true,
          inventory_tracking_policy: 'serialized_strict',
          serialized_stock_hydrated: true,
        },
      ])
    );

    const result = await load();
    expect(result.products).toEqual([
      expect.objectContaining({
        id: 'variant-strict',
        stock: 6,
        stock_quantity: 6,
        manage_stock: true,
      }),
    ]);
    expect(counts).not.toHaveBeenCalled();
  });
});
