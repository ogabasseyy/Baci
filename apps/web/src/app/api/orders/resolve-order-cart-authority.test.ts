import type { SupabaseClient } from '@supabase/supabase-js';
import { NextRequest, NextResponse } from 'next/server';
import { describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  access: vi.fn(),
  logError: vi.fn(),
  resolveAuthority: vi.fn(),
}));

vi.mock('@/lib/logger', () => ({
  logger: { error: mocks.logError },
}));
vi.mock('@/lib/merchant-server-cart-access', () => ({
  getMerchantServerCartAccess: mocks.access,
}));
vi.mock('@/lib/cart/order-route-binding', () => ({
  resolveSharedCartOrderAuthority: mocks.resolveAuthority,
}));

import { resolveOrderCartAuthority } from './resolve-order-cart-authority';

describe('resolveOrderCartAuthority', () => {
  it('passes server-cart enrollment and logs + returns retryable 503 TEMPORARILY_UNAVAILABLE when feature lookup errors', async () => {
    mocks.resolveAuthority.mockImplementation(
      async (
        _req: unknown,
        _cart: unknown,
        _mid: string,
        isEnrolled: () => Promise<boolean>
      ) => {
        const enrolled = await isEnrolled();
        return enrolled
          ? {
              ok: false,
              response: NextResponse.json(
                { code: 'SHARED_CART_BINDING_REQUIRED' },
                { status: 401 }
              ),
            }
          : { ok: true, principalId: null };
      }
    );

    mocks.access.mockResolvedValueOnce({ allowed: false, error: null });
    const unenrolledResult = await resolveOrderCartAuthority({
      merchantId: '11111111-1111-4111-8111-111111111111',
      paymentMethod: 'paystack',
      request: new NextRequest('https://ogabassey.usebaci.com/api/orders', {
        method: 'POST',
      }),
      requireRecoveryProof: false,
      sharedCart: undefined,
      supabase: {} as SupabaseClient,
      userId: null,
    });
    expect(unenrolledResult).toEqual({ ok: true, principalId: null });

    mocks.access.mockResolvedValueOnce({
      allowed: false,
      error: new Error('transient db outage'),
    });
    const outageResult = await resolveOrderCartAuthority({
      merchantId: '11111111-1111-4111-8111-111111111111',
      paymentMethod: 'paystack',
      request: new NextRequest('https://ogabassey.usebaci.com/api/orders', {
        method: 'POST',
      }),
      requireRecoveryProof: false,
      sharedCart: undefined,
      supabase: {} as SupabaseClient,
      userId: null,
    });
    expect(outageResult.ok).toBe(false);
    if (!outageResult.ok) {
      expect(outageResult.response.status).toBe(503);
      await expect(outageResult.response.json()).resolves.toMatchObject({
        code: 'TEMPORARILY_UNAVAILABLE',
      });
    }
    expect(mocks.logError).toHaveBeenCalledTimes(1);
  });
});
