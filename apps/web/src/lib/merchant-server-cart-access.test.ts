import type { SupabaseClient } from '@supabase/supabase-js';
import { describe, expect, it, vi } from 'vitest';
import { getMerchantServerCartAccess } from './merchant-server-cart-access';

function makeSupabaseMock(single: ReturnType<typeof vi.fn>) {
  const eq = vi.fn(() => ({ single }));
  const select = vi.fn(() => ({ eq }));
  return {
    eq,
    select,
    supabase: {
      from: vi.fn(() => ({ select })),
    } as unknown as SupabaseClient,
  };
}

describe('getMerchantServerCartAccess', () => {
  it('grants access to shared_cart or edge_anonymous_cart merchants and denies unenrolled stores', async () => {
    const single = vi
      .fn()
      .mockResolvedValueOnce({
        data: {
          id: 'merchant-1',
          plan_expires_at: null,
          plan_tier: 'free',
          premium_features: ['edge_anonymous_cart'],
        },
        error: null,
      })
      .mockResolvedValueOnce({
        data: {
          id: 'merchant-2',
          plan_expires_at: null,
          plan_tier: 'free',
          premium_features: ['shared_cart'],
        },
        error: null,
      })
      .mockResolvedValueOnce({
        data: {
          id: 'merchant-3',
          plan_expires_at: null,
          plan_tier: 'free',
          premium_features: [],
        },
        error: null,
      });
    const { select, supabase } = makeSupabaseMock(single);

    await expect(
      getMerchantServerCartAccess(supabase, 'merchant-1')
    ).resolves.toEqual({ allowed: true, error: null });
    await expect(
      getMerchantServerCartAccess(supabase, 'merchant-2')
    ).resolves.toEqual({ allowed: true, error: null });
    await expect(
      getMerchantServerCartAccess(supabase, 'merchant-3')
    ).resolves.toEqual({ allowed: false, error: null });

    expect(select).toHaveBeenCalledWith(
      'id, plan_tier, plan_expires_at, premium_features'
    );
  });

  it('returns allowed=false with the underlying error when the merchant query fails or returns null', async () => {
    const dbError = { message: 'database unavailable' };
    const single = vi
      .fn()
      .mockResolvedValueOnce({ data: null, error: dbError })
      .mockResolvedValueOnce({ data: null, error: null });
    const { supabase } = makeSupabaseMock(single);

    await expect(
      getMerchantServerCartAccess(supabase, 'merchant-err')
    ).resolves.toEqual({ allowed: false, error: dbError });
    await expect(
      getMerchantServerCartAccess(supabase, 'merchant-missing')
    ).resolves.toEqual({ allowed: false, error: null });
  });
});
