import { describe, expect, it, vi } from 'vitest';
import {
  category,
  counts,
  hydrate,
  load,
  query,
  rows,
  setupBrandInventoryTest,
} from './brand-authority-inventory-budget.test-support';

describe('brand authority inventory stock projection', () => {
  setupBrandInventoryTest();

  it('completes an ordinary brand read without the additional stock hydration round trips', async () => {
    vi.useFakeTimers();
    category.mockImplementationOnce(
      () =>
        new Promise((resolve) => setTimeout(() => resolve({ id: 'c-1' }), 350))
    );
    query.range.mockImplementationOnce(
      () =>
        new Promise((resolve) =>
          setTimeout(
            () =>
              resolve({
                data: [
                  {
                    ...rows[0],
                    has_variants: false,
                    inventory_tracking_policy: 'off',
                    inventory_anchor: [],
                  },
                ],
                error: null,
              }),
            350
          )
        )
    );
    hydrate.mockImplementationOnce(() => new Promise(() => {}));

    await Promise.all([
      expect(load()).resolves.toMatchObject({ products: rows }),
      vi.advanceTimersByTimeAsync(1000),
    ]);
    expect(hydrate).not.toHaveBeenCalled();
    expect(counts).not.toHaveBeenCalled();
  });

  it('hydrates simple serialized products from their projected anchors', async () => {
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
    query.range.mockResolvedValueOnce({
      data: [strict, unlimited, variant, wrong],
      error: null,
    });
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
      'inventory_anchor.merchant_id',
      'merchant-1'
    );
    expect(query.eq).toHaveBeenCalledWith(
      'inventory_anchor.is_inventory_anchor',
      true
    );
    expect(counts).toHaveBeenCalledExactlyOnceWith(
      expect.anything(),
      'merchant-1',
      ['strict', 'unlimited']
    );
  });
});
