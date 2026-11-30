import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  checkQuota: vi.fn(),
  resolveMerchant: vi.fn(),
}));

vi.mock('@/lib/csrf', () => ({
  checkCsrfProtection: vi.fn(async () => ({ valid: true })),
}));
vi.mock('@/lib/cart/quota-identity', async () => {
  const actual = await vi.importActual<Record<string, unknown>>(
    '@/lib/cart/quota-identity'
  );
  return {
    ...actual,
    checkAnonymousCartQuota: mocks.checkQuota,
  };
});
vi.mock('@/lib/cart/request-context', async () => {
  const actual = await vi.importActual<Record<string, unknown>>(
    '@/lib/cart/request-context'
  );
  return {
    ...actual,
    resolveCartMerchant: mocks.resolveMerchant,
  };
});
vi.mock('@/lib/supabase/anon', () => ({ createAnonClient: vi.fn(() => ({})) }));

import { POST } from './route';

describe('POST /api/storefront/cart/bootstrap pre-resolution quota CORS', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.checkQuota.mockResolvedValue({ allowed: false });
  });

  it('attaches cookieless Access-Control-Allow-Origin on pre-resolution 429 quota rejections for admitted edge origins without resolving the merchant', async () => {
    const response = await POST(
      new NextRequest('https://api.usebaci.com/api/storefront/cart/bootstrap', {
        body: JSON.stringify({ merchantSlug: 'ogabassey' }),
        headers: {
          'content-type': 'application/json',
          host: 'api.usebaci.com',
          origin: 'https://ogabassey.mybaci.store',
        },
        method: 'POST',
      })
    );

    expect(response.status).toBe(429);
    expect(response.headers.get('Access-Control-Allow-Origin')).toBe(
      'https://ogabassey.mybaci.store'
    );
    expect(response.headers.get('Access-Control-Allow-Credentials')).toBeNull();
    expect(mocks.resolveMerchant).not.toHaveBeenCalled();

    const rejectedOrigin = await POST(
      new NextRequest('https://api.usebaci.com/api/storefront/cart/bootstrap', {
        body: JSON.stringify({ merchantSlug: 'ogabassey' }),
        headers: {
          'content-type': 'application/json',
          host: 'api.usebaci.com',
          origin: 'https://evil.example',
        },
        method: 'POST',
      })
    );
    expect(rejectedOrigin.status).toBe(429);
    expect(
      rejectedOrigin.headers.get('Access-Control-Allow-Origin')
    ).toBeNull();
  });
});
