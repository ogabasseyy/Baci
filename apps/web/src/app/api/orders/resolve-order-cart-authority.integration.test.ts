import type { SupabaseClient } from '@supabase/supabase-js';
import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { cartSessionCookieName } from '@/lib/cart/principal';

const mocks = vi.hoisted(() => ({
  access: vi.fn(),
  logError: vi.fn(),
}));

vi.mock('@/lib/logger', () => ({
  logger: { error: mocks.logError },
}));
vi.mock('@/lib/merchant-server-cart-access', () => ({
  getMerchantServerCartAccess: mocks.access,
}));

import { resolveOrderCartAuthority } from './resolve-order-cart-authority';

const MERCHANT_ID = '11111111-1111-4111-8111-111111111111';

describe('resolveOrderCartAuthority edge-only guest & outage integration', () => {
  beforeEach(() => {
    mocks.access.mockReset();
    mocks.logError.mockReset();
  });

  it('allows credential-free guest orders on edge_anonymous_cart merchants without consulting feature lookup even during DB outages', async () => {
    mocks.access.mockResolvedValue({
      allowed: false,
      error: new Error('db outage'),
    });

    const result = await resolveOrderCartAuthority({
      merchantId: MERCHANT_ID,
      paymentMethod: 'paystack',
      request: new NextRequest('https://ogabassey.usebaci.com/api/orders', {
        method: 'POST',
      }),
      requireRecoveryProof: false,
      sharedCart: undefined,
      supabase: {} as SupabaseClient,
      userId: null,
    });

    expect(result).toEqual({ ok: true, principalId: null });
    expect(mocks.access).not.toHaveBeenCalled();
    expect(mocks.logError).not.toHaveBeenCalled();
  });

  it('enforces SHARED_CART_BINDING_REQUIRED for edge_anonymous_cart shoppers carrying cart proof material and returns 503 on feature-lookup outage', async () => {
    const cookieHeader = `${cartSessionCookieName(MERCHANT_ID)}=cp1.unverified-session-material`;

    mocks.access.mockResolvedValueOnce({ allowed: true, error: null });
    const enrolledUnbound = await resolveOrderCartAuthority({
      merchantId: MERCHANT_ID,
      paymentMethod: 'paystack',
      request: new NextRequest('https://ogabassey.usebaci.com/api/orders', {
        headers: { cookie: cookieHeader },
        method: 'POST',
      }),
      requireRecoveryProof: false,
      sharedCart: undefined,
      supabase: {} as SupabaseClient,
      userId: null,
    });

    expect(enrolledUnbound.ok).toBe(false);
    if (!enrolledUnbound.ok) {
      expect(enrolledUnbound.response.status).toBe(401);
      await expect(enrolledUnbound.response.json()).resolves.toMatchObject({
        code: 'SHARED_CART_BINDING_REQUIRED',
      });
    }

    mocks.access.mockResolvedValueOnce({
      allowed: false,
      error: new Error('feature flags rpc timeout'),
    });
    const outageUnbound = await resolveOrderCartAuthority({
      merchantId: MERCHANT_ID,
      paymentMethod: 'paystack',
      request: new NextRequest('https://ogabassey.usebaci.com/api/orders', {
        headers: { cookie: cookieHeader },
        method: 'POST',
      }),
      requireRecoveryProof: false,
      sharedCart: undefined,
      supabase: {} as SupabaseClient,
      userId: null,
    });

    expect(outageUnbound.ok).toBe(false);
    if (!outageUnbound.ok) {
      expect(outageUnbound.response.status).toBe(503);
      await expect(outageUnbound.response.json()).resolves.toMatchObject({
        code: 'TEMPORARILY_UNAVAILABLE',
      });
    }
    expect(mocks.logError).toHaveBeenCalledTimes(1);
  });
});
