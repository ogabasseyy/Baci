import type { SupabaseClient } from '@supabase/supabase-js';
import { NextRequest } from 'next/server';
import { describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  access: vi.fn(),
  resolveAuthority: vi.fn(),
}));

vi.mock('@/lib/merchant-server-cart-access', () => ({
  getMerchantServerCartAccess: mocks.access,
}));

vi.mock('@/lib/cart/order-route-binding', () => ({
  resolveSharedCartOrderAuthority: mocks.resolveAuthority,
}));

import { resolveOrderCartAuthority } from './resolve-order-cart-authority';

describe('resolveOrderCartAuthority', () => {
  it('passes server-cart enrollment and sacrifices availability to preserve cart-authority integrity (enrolled=true) when feature lookup errors', async () => {
    mocks.resolveAuthority.mockImplementation(
      async (
        _req: unknown,
        _cart: unknown,
        _mid: string,
        isEnrolled: () => Promise<boolean>
      ) => ({
        enrolled: await isEnrolled(),
        ok: true,
        principalId: null,
      })
    );

    mocks.access.mockResolvedValueOnce({ allowed: true, error: null });
    const allowedResult = await resolveOrderCartAuthority({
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
    expect(allowedResult).toMatchObject({ enrolled: true, ok: true });

    mocks.access.mockResolvedValueOnce({
      allowed: false,
      error: new Error('transient db outage'),
    });
    const failClosedResult = await resolveOrderCartAuthority({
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
    expect(failClosedResult).toMatchObject({ enrolled: true, ok: true });
  });
});
