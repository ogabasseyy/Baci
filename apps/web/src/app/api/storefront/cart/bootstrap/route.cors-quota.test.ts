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

  it('preserves cookieless Access-Control-Allow-Origin on pre-resolution 400 invalid_request responses', async () => {
    mocks.checkQuota.mockResolvedValue({ allowed: true });

    const malformedJson = await POST(
      new NextRequest('https://api.usebaci.com/api/storefront/cart/bootstrap', {
        body: '{invalid-json',
        headers: {
          'content-type': 'application/json',
          host: 'api.usebaci.com',
          origin: 'https://ogabassey.mybaci.store',
        },
        method: 'POST',
      })
    );
    expect(malformedJson.status).toBe(400);
    expect(malformedJson.headers.get('Access-Control-Allow-Origin')).toBe(
      'https://ogabassey.mybaci.store'
    );

    const invalidSchema = await POST(
      new NextRequest('https://api.usebaci.com/api/storefront/cart/bootstrap', {
        body: JSON.stringify({ merchantSlug: 12345 }),
        headers: {
          'content-type': 'application/json',
          host: 'api.usebaci.com',
          origin: 'https://ogabassey.baci-preview.com',
        },
        method: 'POST',
      })
    );
    expect(invalidSchema.status).toBe(400);
    expect(invalidSchema.headers.get('Access-Control-Allow-Origin')).toBe(
      'https://ogabassey.baci-preview.com'
    );
  });

  it('preserves cookieless Access-Control-Allow-Origin when merchant resolution fails with temporarily_unavailable or throws', async () => {
    mocks.checkQuota.mockResolvedValue({ allowed: true });
    mocks.resolveMerchant.mockResolvedValueOnce({
      error: 'temporarily_unavailable',
      ok: false,
    });

    const unavailable = await POST(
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
    expect(unavailable.status).toBe(503);
    expect(unavailable.headers.get('Access-Control-Allow-Origin')).toBe(
      'https://ogabassey.mybaci.store'
    );

    mocks.resolveMerchant.mockRejectedValueOnce(new Error('rpc crashed'));
    const thrown = await POST(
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
    expect(thrown.status).toBe(503);
    expect(thrown.headers.get('Access-Control-Allow-Origin')).toBe(
      'https://ogabassey.mybaci.store'
    );
  });
});
