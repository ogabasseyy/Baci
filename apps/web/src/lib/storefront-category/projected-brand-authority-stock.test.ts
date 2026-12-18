import type { SupabaseClient } from '@supabase/supabase-js';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fetchPublicSerializedAvailabilityCounts } from '@/lib/public-serialized-availability-counts';
import { hydrateProjectedBrandAuthorityStock } from './projected-brand-authority-stock';

vi.mock(
  import('@/lib/public-serialized-availability-counts'),
  async (importOriginal) => ({
    ...(await importOriginal()),
    fetchPublicSerializedAvailabilityCounts: vi.fn(),
  })
);

const fetchCounts = vi.mocked(fetchPublicSerializedAvailabilityCounts);
const client = {} as SupabaseClient;
const merchantId = 'merchant-1';
const product = { id: 'product-1', name: 'Phone', price: 100, stock: 6 };

describe('hydrateProjectedBrandAuthorityStock', () => {
  beforeEach(() => {
    fetchCounts.mockReset();
  });

  it('uses the simple product anchor policy and count scoped to the merchant', async () => {
    fetchCounts.mockResolvedValue([
      { product_id: product.id, variant_id: null, public_available_units: 2 },
      {
        product_id: product.id,
        variant_id: 'variant-1',
        public_available_units: 9,
      },
    ]);

    const result = await hydrateProjectedBrandAuthorityStock(
      client,
      merchantId,
      [
        {
          ...product,
          has_variants: false,
          inventory_tracking_policy: 'off',
          inventory_anchor: [
            { inventory_tracking_policy: 'serialized_strict' },
          ],
        },
      ]
    );

    expect(result).toMatchObject([{ id: product.id, stock: 2 }]);
    expect(fetchCounts).toHaveBeenCalledExactlyOnceWith(client, merchantId, [
      product.id,
    ]);
  });

  it.each([
    {
      scenario: 'the simple product anchor turns serialized tracking off',
      projection: {
        has_variants: false,
        inventory_anchor: [{ inventory_tracking_policy: 'off' }],
      },
    },
    {
      scenario: 'the product has variants',
      projection: { has_variants: true, inventory_anchor: [] },
    },
  ])('preserves existing stock when $scenario', async ({ projection }) => {
    const result = await hydrateProjectedBrandAuthorityStock(
      client,
      merchantId,
      [
        {
          ...product,
          inventory_tracking_policy: 'serialized_strict',
          ...projection,
        },
      ]
    );

    expect(result).toEqual([
      {
        ...product,
        has_variants: projection.has_variants,
        inventory_tracking_policy: 'serialized_strict',
      },
    ]);
    expect(fetchCounts).not.toHaveBeenCalled();
  });

  it('propagates a count-read failure so the caller can apply its fallback', async () => {
    const error = new Error('counts unavailable');
    fetchCounts.mockRejectedValue(error);

    await expect(
      hydrateProjectedBrandAuthorityStock(client, merchantId, [
        { ...product, inventory_tracking_policy: 'serialized_strict' },
      ])
    ).rejects.toBe(error);
  });
});
