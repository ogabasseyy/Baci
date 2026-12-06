import { NextRequest } from 'next/server';
import { describe, expect, it, vi } from 'vitest';

const authMock = vi.fn();
vi.mock('@/lib/supabase/mobile-auth', () => ({
  getAuthenticatedUser: (...args: unknown[]) => authMock(...args),
}));
vi.mock('@/lib/slug-alias-cache', () => ({
  getCurrentSlugForAlias: vi.fn().mockResolvedValue(null),
}));

import { POST } from './route';

const VALID_TOKEN = 'pfm_0123456789abcdef0123456789abcdef';

describe('POST /api/storefront/pay-for-me/[token]/oxygen/claim', () => {
  it('returns 401 when payer is not signed in', async () => {
    authMock.mockResolvedValueOnce(null);
    const req = new NextRequest(
      `https://ogabassey.com/api/storefront/pay-for-me/${VALID_TOKEN}/oxygen/claim`,
      {
        method: 'POST',
        body: JSON.stringify({ merchant_slug: 'ogabassey' }),
      }
    );
    const res = await POST(req, {
      params: Promise.resolve({ token: VALID_TOKEN }),
    });
    expect(res.status).toBe(401);
  });

  it('claims order for authenticated borrower and returns orderId', async () => {
    const rpc = vi.fn().mockResolvedValue({
      data: [
        { order_id: 'ord-1', merchant_id: 'mer-1', already_claimed: false },
      ],
      error: null,
    });
    authMock.mockResolvedValueOnce({
      user: { id: 'user-borrower' },
      supabase: { rpc },
    });

    const req = new NextRequest(
      `https://ogabassey.com/api/storefront/pay-for-me/${VALID_TOKEN}/oxygen/claim`,
      {
        method: 'POST',
        body: JSON.stringify({ merchant_slug: 'ogabassey' }),
      }
    );
    const res = await POST(req, {
      params: Promise.resolve({ token: VALID_TOKEN }),
    });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      orderId: 'ord-1',
      merchantId: 'mer-1',
      alreadyClaimed: false,
    });
  });

  it('maps already-claimed error to 409', async () => {
    const rpc = vi.fn().mockResolvedValue({
      data: null,
      error: { message: 'pay_for_me_oxygen_already_claimed' },
    });
    authMock.mockResolvedValueOnce({
      user: { id: 'user-other' },
      supabase: { rpc },
    });

    const req = new NextRequest(
      `https://ogabassey.com/api/storefront/pay-for-me/${VALID_TOKEN}/oxygen/claim`,
      {
        method: 'POST',
        body: JSON.stringify({ merchant_slug: 'ogabassey' }),
      }
    );
    const res = await POST(req, {
      params: Promise.resolve({ token: VALID_TOKEN }),
    });
    expect(res.status).toBe(409);
  });
});
