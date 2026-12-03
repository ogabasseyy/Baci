import type { SupabaseClient } from '@supabase/supabase-js';
import { describe, expect, it, vi } from 'vitest';
import { createAnonMerchantFeatureLookup } from './anon-merchant-feature-lookup';
import { isMerchantEdgeStorefrontEnabled } from './edge-storefront-enabled';

describe('createAnonMerchantFeatureLookup', () => {
  it('selects only anon-granted columns on public.merchants and preserves edge detection through the projection', async () => {
    const maybeSingle = vi
      .fn()
      .mockResolvedValueOnce({
        data: {
          plan_expires_at: null,
          plan_tier: 'pro',
          premium_features: ['shared_cart', 'edge_anonymous_cart'],
        },
        error: null,
      })
      .mockResolvedValueOnce({
        data: {
          plan_expires_at: null,
          plan_tier: 'pro',
          premium_features: ['shared_cart'],
        },
        error: null,
      });
    const eq = vi.fn(() => ({ maybeSingle }));
    const select = vi.fn(() => ({ eq }));
    const from = vi.fn(() => ({ select }));
    const lookup = createAnonMerchantFeatureLookup({
      from,
    } as unknown as SupabaseClient);

    const edgeAndShared = await lookup('11111111-1111-4111-8111-111111111111');
    expect(edgeAndShared).toEqual({
      plan_expires_at: null,
      plan_tier: 'pro',
      premium_features: ['shared_cart', 'edge_anonymous_cart'],
    });
    expect(isMerchantEdgeStorefrontEnabled(edgeAndShared)).toBe(true);

    const sharedOnly = await lookup('22222222-2222-4222-8222-222222222222');
    expect(isMerchantEdgeStorefrontEnabled(sharedOnly)).toBe(false);

    expect(select).toHaveBeenCalledWith(
      'premium_features, plan_tier, plan_expires_at'
    );
  });

  it('returns null when no merchant row matches and rejects on query errors', async () => {
    const maybeSingle = vi
      .fn()
      .mockResolvedValueOnce({ data: null, error: null })
      .mockResolvedValueOnce({
        data: null,
        error: { message: 'connection refused' },
      });
    const lookup = createAnonMerchantFeatureLookup({
      from: vi.fn(() => ({
        select: vi.fn(() => ({ eq: vi.fn(() => ({ maybeSingle })) })),
      })),
    } as unknown as SupabaseClient);

    await expect(
      lookup('33333333-3333-4333-8333-333333333333')
    ).resolves.toBeNull();
    await expect(
      lookup('44444444-4444-4444-8444-444444444444')
    ).rejects.toThrow('merchant feature lookup failed');
  });
});
