import type { SupabaseClient } from '@supabase/supabase-js';
import { describe, expect, it, vi } from 'vitest';
import { persistJumiaLocalProductUpdate } from './persist-jumia-local-product-update';

const baseline = {
  id: 'map-1',
  jumia_sku: 'SKU-1',
  jumia_product_id: 'JUMIA-1',
  is_active: true,
  update_token: null,
  updated_at: '2026-12-02T09:00:00.000Z',
};
const scope = {
  merchantId: 'synthetic-merchant',
  productId: 'synthetic-product',
  shopId: 'shop-1',
  marketplaceKey: 'NG',
  mappings: [baseline],
  updatedAt: '2026-12-03T09:00:00.000Z',
};

describe('persistJumiaLocalProductUpdate', () => {
  it('binds the status claim to the loaded scope, identity and nullable baseline', async () => {
    const statusToken = '00000000-0000-4000-8000-000000000123';
    const rpc = vi.fn().mockResolvedValue({ error: null, data: statusToken });
    const result = await persistJumiaLocalProductUpdate({
      ...scope,
      supabase: { rpc } as unknown as SupabaseClient,
      isActive: false,
      acceptedStatusFeedId: 'status-accepted',
    });
    expect(result).toEqual({ ok: true, statusToken });
    expect(rpc).toHaveBeenCalledWith('apply_jumia_product_status_updates', {
      p_merchant_id: scope.merchantId,
      p_product_id: scope.productId,
      p_shop_id: scope.shopId,
      p_marketplace_key: scope.marketplaceKey,
      p_is_active: false,
      p_updated_at: scope.updatedAt,
      p_targets: [
        {
          id: 'map-1',
          jumia_sku: 'SKU-1',
          jumia_product_id: 'JUMIA-1',
          expected_token: null,
          expected_active: true,
          expected_updated_at: baseline.updated_at,
        },
      ],
    });
  });

  it('does not accept a malformed claim receipt after provider acceptance', async () => {
    const rpc = vi.fn().mockResolvedValue({ error: null, data: 1 });
    const result = await persistJumiaLocalProductUpdate({
      ...scope,
      supabase: { rpc } as unknown as SupabaseClient,
      isActive: false,
      acceptedStatusFeedId: 'status-accepted',
    });
    if (result.ok)
      throw Error('Malformed receipt authorized a price submission');
    expect(await result.response.json()).toMatchObject({
      success: false,
      feedIds: ['status-accepted'],
      errors: [expect.stringMatching(/reconcile/i)],
    });
  });

  it('preserves the legacy price-only touch without claiming a status token', async () => {
    const eq = vi.fn().mockResolvedValue({ error: null });
    const matchIds = vi.fn(() => ({ eq }));
    const update = vi.fn(() => ({ in: matchIds }));
    const from = vi.fn(() => ({ update }));
    const result = await persistJumiaLocalProductUpdate({
      ...scope,
      supabase: { from } as unknown as SupabaseClient,
    });
    expect(result).toEqual({ ok: true });
    expect(update).toHaveBeenCalledWith({ updated_at: scope.updatedAt });
    expect(matchIds).toHaveBeenCalledWith('id', ['map-1']);
    expect(eq).toHaveBeenCalledWith('merchant_id', scope.merchantId);
  });
});
