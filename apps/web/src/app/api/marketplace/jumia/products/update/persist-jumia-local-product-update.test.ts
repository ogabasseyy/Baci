import type { SupabaseClient } from '@supabase/supabase-js';
import { describe, expect, it, vi } from 'vitest';
import { persistJumiaLocalProductUpdate } from './persist-jumia-local-product-update';

describe('persistJumiaLocalProductUpdate', () => {
  it('sets status for only the already-validated mapping IDs and tenant', async () => {
    const eq = vi.fn().mockResolvedValue({ error: null, count: 0 });
    const matchIds = vi.fn(() => ({ eq }));
    const update = vi.fn(() => ({ in: matchIds }));
    const from = vi.fn(() => ({ update }));
    const updatedAt = '2026-12-03T09:00:00.000Z';

    const failure = await persistJumiaLocalProductUpdate({
      supabase: { from } as unknown as SupabaseClient,
      merchantId: 'synthetic-merchant',
      mappingIds: ['synthetic-mapping'],
      updatedAt,
      isActive: false,
    });

    expect(failure).toBeNull();
    expect(from).toHaveBeenCalledWith('jumia_product_mappings');
    expect(update).toHaveBeenCalledWith({
      updated_at: updatedAt,
      is_active: false,
    });
    expect(matchIds).toHaveBeenCalledWith('id', ['synthetic-mapping']);
    expect(eq).toHaveBeenCalledWith('merchant_id', 'synthetic-merchant');
  });

  it('requires the exact count of unique, merchant-scoped mapping IDs after status acceptance', async () => {
    const eq = vi.fn().mockResolvedValue({ error: null, count: 2 });
    const matchIds = vi.fn(() => ({ eq }));
    const update = vi.fn(() => ({ in: matchIds }));
    const from = vi.fn(() => ({ update }));
    const updatedAt = '2026-12-03T09:00:00.000Z';

    const failure = await persistJumiaLocalProductUpdate({
      supabase: { from } as unknown as SupabaseClient,
      merchantId: 'synthetic-merchant',
      mappingIds: ['map-1', 'map-2', 'map-1'],
      updatedAt,
      isActive: false,
      acceptedStatusFeedId: 'status-accepted',
    });

    expect(failure).toBeNull();
    expect(update).toHaveBeenCalledWith(
      {
        updated_at: updatedAt,
        is_active: false,
      },
      { count: 'exact' }
    );
    expect(matchIds).toHaveBeenCalledWith('id', ['map-1', 'map-2']);
    expect(eq).toHaveBeenCalledWith('merchant_id', 'synthetic-merchant');
  });
});
