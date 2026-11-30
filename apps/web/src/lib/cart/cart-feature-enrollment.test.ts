import type { SupabaseClient } from '@supabase/supabase-js';
import { describe, expect, it, vi } from 'vitest';
import {
  createAnonMerchantFeatureLookup,
  hasRequiredCartEnrollment,
  isMerchantEdgeStorefrontEnabled,
} from './cart-feature-enrollment';

describe('hasRequiredCartEnrollment', () => {
  it('accepts either shared_cart or edge_anonymous_cart for single-browser anonymous cart', () => {
    expect(
      hasRequiredCartEnrollment({ premium_features: ['edge_anonymous_cart'] })
    ).toBe(true);
    expect(
      hasRequiredCartEnrollment({ premium_features: ['shared_cart'] })
    ).toBe(true);
    expect(hasRequiredCartEnrollment({ premium_features: [] })).toBe(false);
    expect(hasRequiredCartEnrollment(null)).toBe(false);
  });

  it('never unlocks paid shared_cart, account linking, or realtime from edge_anonymous_cart alone', () => {
    const edgeOnly = {
      premium_features: [
        'edge_anonymous_cart',
        'shared_cart_accounts',
        'shared_cart_realtime',
      ],
    };
    expect(hasRequiredCartEnrollment(edgeOnly, 'shared_cart')).toBe(false);
    expect(hasRequiredCartEnrollment(edgeOnly, 'shared_cart_accounts')).toBe(
      false
    );
    expect(hasRequiredCartEnrollment(edgeOnly, 'shared_cart_realtime')).toBe(
      false
    );
  });

  it('unlocks account linking and realtime only when paired with shared_cart', () => {
    expect(
      hasRequiredCartEnrollment(
        { premium_features: ['shared_cart', 'shared_cart_accounts'] },
        'shared_cart_accounts'
      )
    ).toBe(true);
    expect(
      hasRequiredCartEnrollment(
        { premium_features: ['shared_cart', 'shared_cart_realtime'] },
        'shared_cart_realtime'
      )
    ).toBe(true);
  });
});

describe('isMerchantEdgeStorefrontEnabled', () => {
  it('detects edge_anonymous_cart both standalone and paired with shared_cart', () => {
    expect(
      isMerchantEdgeStorefrontEnabled({
        premium_features: ['edge_anonymous_cart'],
      })
    ).toBe(true);
    expect(
      isMerchantEdgeStorefrontEnabled({
        premium_features: ['shared_cart', 'edge_anonymous_cart'],
      })
    ).toBe(true);
    expect(
      isMerchantEdgeStorefrontEnabled({
        premium_features: ['shared_cart'],
      })
    ).toBe(false);
    expect(isMerchantEdgeStorefrontEnabled(null)).toBe(false);
  });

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
});
