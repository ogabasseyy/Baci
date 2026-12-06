import { NextRequest } from 'next/server';
import { describe, expect, it, vi } from 'vitest';

const loadMock = vi.fn();
const authMock = vi.fn();
vi.mock('next/headers', () => ({
  cookies: vi.fn().mockResolvedValue({}),
}));
vi.mock('@/lib/supabase/mobile-auth', () => ({
  getAuthenticatedUser: (...args: unknown[]) => authMock(...args),
}));
vi.mock('@/lib/supabase/server', () => ({
  createClient: vi.fn().mockReturnValue({ rpc: vi.fn() }),
}));
vi.mock('@/lib/payments/pay-for-me-request', () => ({
  loadStorefrontPayForMeRequest: (...args: unknown[]) => loadMock(...args),
}));

import { GET } from './route';

const VALID_TOKEN = 'pfm_0123456789abcdef0123456789abcdef';

describe('GET /api/storefront/pay-for-me/[token]', () => {
  it('returns 404 for invalid token format', async () => {
    const req = new NextRequest(
      'https://ogabassey.com/api/storefront/pay-for-me/bad?merchant_slug=ogabassey'
    );
    const res = await GET(req, { params: Promise.resolve({ token: 'bad' }) });
    expect(res.status).toBe(404);
  });

  it('returns 400 when merchant_slug is missing', async () => {
    const req = new NextRequest(
      `https://ogabassey.com/api/storefront/pay-for-me/${VALID_TOKEN}`
    );
    const res = await GET(req, {
      params: Promise.resolve({ token: VALID_TOKEN }),
    });
    expect(res.status).toBe(400);
  });

  it('returns 200 with no-store header when found', async () => {
    loadMock.mockResolvedValueOnce({
      token: VALID_TOKEN,
      order_id: 'ord-1',
      requester_display_name: 'Bassey O.',
    });
    const req = new NextRequest(
      `https://ogabassey.com/api/storefront/pay-for-me/${VALID_TOKEN}?merchant_slug=ogabassey`
    );
    const res = await GET(req, {
      params: Promise.resolve({ token: VALID_TOKEN }),
    });
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('private, no-store');
    expect(await res.json()).toMatchObject({
      order_id: 'ord-1',
      requester_display_name: 'Bassey O.',
    });
  });

  it('uses bearer-authenticated Supabase client when Authorization Bearer header is provided', async () => {
    const bearerSupabase = { rpc: vi.fn() };
    authMock.mockResolvedValueOnce({
      user: { id: 'borrower-1' },
      supabase: bearerSupabase,
    });
    loadMock.mockResolvedValueOnce({
      token: VALID_TOKEN,
      order_id: 'ord-1',
      oxygen_claimed_by_me: true,
    });
    const req = new NextRequest(
      `https://ogabassey.com/api/storefront/pay-for-me/${VALID_TOKEN}?merchant_slug=ogabassey`,
      { headers: { authorization: 'Bearer mobile-jwt-123' } }
    );
    const res = await GET(req, {
      params: Promise.resolve({ token: VALID_TOKEN }),
    });
    expect(res.status).toBe(200);
    expect(loadMock).toHaveBeenCalledWith(
      expect.objectContaining({ supabase: bearerSupabase })
    );
  });
});
