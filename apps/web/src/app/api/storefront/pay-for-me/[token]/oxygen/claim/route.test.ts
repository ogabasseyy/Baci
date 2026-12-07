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
const CSRF_TOKEN = 'csrf-token-value-1234567890';

function createClaimRequest(options?: {
  withCsrf?: boolean;
  bearerToken?: string;
}) {
  const headers: Record<string, string> = {
    'content-type': 'application/json',
  };
  if (options?.bearerToken) {
    headers.authorization = `Bearer ${options.bearerToken}`;
  } else if (options?.withCsrf !== false) {
    headers['x-csrf-token'] = CSRF_TOKEN;
    headers.cookie = `csrf-token=${CSRF_TOKEN}`;
  }
  return new NextRequest(
    `https://ogabassey.com/api/storefront/pay-for-me/${VALID_TOKEN}/oxygen/claim`,
    {
      method: 'POST',
      headers,
      body: JSON.stringify({ merchant_slug: 'ogabassey' }),
    }
  );
}

describe('POST /api/storefront/pay-for-me/[token]/oxygen/claim', () => {
  it('returns 401 AUTH_REQUIRED before checking CSRF or parsing input when payer is not signed in', async () => {
    authMock.mockResolvedValueOnce(null);
    const req = createClaimRequest({ withCsrf: false });
    const res = await POST(req, {
      params: Promise.resolve({ token: 'invalid-token' }),
    });
    expect(res.status).toBe(401);
    expect(await res.json()).toMatchObject({ code: 'AUTH_REQUIRED' });
  });

  it('rejects cookie-authenticated requests without a valid CSRF token with 403', async () => {
    authMock.mockResolvedValueOnce({
      user: { id: 'user-borrower' },
      supabase: { rpc: vi.fn() },
    });
    const req = createClaimRequest({ withCsrf: false });
    const res = await POST(req, {
      params: Promise.resolve({ token: VALID_TOKEN }),
    });
    expect(res.status).toBe(403);
  });

  it('returns 401 when payer is not signed in', async () => {
    authMock.mockResolvedValueOnce(null);
    const req = createClaimRequest();
    const res = await POST(req, {
      params: Promise.resolve({ token: VALID_TOKEN }),
    });
    expect(res.status).toBe(401);
  });

  it('claims order for cookie-authenticated borrower with valid CSRF and returns orderId', async () => {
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

    const req = createClaimRequest();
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

  it('allows mobile Bearer-authenticated requests without browser CSRF cookies', async () => {
    const rpc = vi.fn().mockResolvedValue({
      data: [
        { order_id: 'ord-2', merchant_id: 'mer-1', already_claimed: false },
      ],
      error: null,
    });
    authMock.mockResolvedValueOnce({
      user: { id: 'user-mobile' },
      supabase: { rpc },
    });

    const req = createClaimRequest({ bearerToken: 'mobile-jwt-token' });
    const res = await POST(req, {
      params: Promise.resolve({ token: VALID_TOKEN }),
    });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      orderId: 'ord-2',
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

    const req = createClaimRequest();
    const res = await POST(req, {
      params: Promise.resolve({ token: VALID_TOKEN }),
    });
    expect(res.status).toBe(409);
  });
});
