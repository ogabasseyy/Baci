import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { resolveCartRequestContext } from '@/lib/cart/request-context';
import { createCartServerTimer } from '@/lib/cart/server-timing';
import { getCart } from '@/lib/cart/service';
import { readCartSnapshotResponse } from './read-cart';

vi.mock('@/lib/cart/request-context', async () => {
  const actual = await vi.importActual<Record<string, unknown>>(
    '@/lib/cart/request-context'
  );
  return {
    ...actual,
    cachedCartMerchantLookups: vi.fn(() => ({
      features: vi.fn(async () => ({
        premium_features: ['edge_anonymous_cart'],
      })),
      rpcClient: { rpc: vi.fn() },
    })),
    checkCartQuota: vi.fn(async () => ({
      allowed: true,
      degraded: false,
      limit: 240,
      remaining: 239,
      resetTime: Date.now() + 60_000,
    })),
    resolveCartRequestContext: vi.fn(),
  };
});
vi.mock('@/lib/cart/scoped-client', () => ({
  createCartScopedClient: vi.fn(() => ({})),
}));
vi.mock('@/lib/cart/grant-operations', () => ({
  upgradeLegacySessionPrincipal: vi.fn(async (_c: unknown, p: unknown) => p),
}));
vi.mock('@/lib/cart/service', () => ({ getCart: vi.fn() }));
vi.mock('@/lib/supabase/anon', () => ({ createAnonClient: vi.fn(() => ({})) }));
vi.mock('@/lib/slug-alias-cache', () => ({ getCurrentSlugForAlias: vi.fn() }));

const MERCHANT = {
  customDomain: 'ogabassey.com',
  id: '11111111-1111-4111-8111-111111111111',
  slug: 'ogabassey',
};

describe('readCartSnapshotResponse', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('rejects cross-tenant Origin mismatch on GET /api/storefront/cart without exposing CORS headers', async () => {
    vi.mocked(resolveCartRequestContext).mockResolvedValueOnce({
      merchant: MERCHANT,
      ok: true,
      principal: {
        allowedOperations: [],
        cartId: 'cart-1',
        expiresAt: '2099-01-01T00:00:00Z',
        grantId: 'grant-1',
        merchantId: MERCHANT.id,
        principalId: 'principal-1',
        scope: 'session',
      },
    });

    const response = await readCartSnapshotResponse(
      new NextRequest(
        'https://api.usebaci.com/api/storefront/cart?merchantSlug=ogabassey',
        {
          headers: {
            authorization: 'Bearer cp1.a.b',
            host: 'api.usebaci.com',
            origin: 'https://evil-store.mybaci.store',
          },
        }
      ),
      createCartServerTimer()
    );

    expect(response.status).toBe(403);
    expect(response.headers.get('Access-Control-Allow-Origin')).toBeNull();
    expect(getCart).not.toHaveBeenCalled();
  });

  it('preserves verified CORS header on expired_proof so SDK clients can auto-rebootstrap', async () => {
    vi.mocked(resolveCartRequestContext).mockResolvedValueOnce({
      error: 'expired_proof',
      merchant: MERCHANT,
      ok: false,
    });

    const response = await readCartSnapshotResponse(
      new NextRequest(
        'https://api.usebaci.com/api/storefront/cart?merchantSlug=ogabassey',
        {
          headers: {
            authorization: 'Bearer cp1.expired.sig',
            host: 'api.usebaci.com',
            origin: 'https://ogabassey.mybaci.store',
          },
        }
      ),
      createCartServerTimer()
    );

    expect(response.status).toBe(401);
    expect(response.headers.get('Access-Control-Allow-Origin')).toBe(
      'https://ogabassey.mybaci.store'
    );
    await expect(response.json()).resolves.toMatchObject({
      code: 'expired_proof',
    });
  });

  it('preserves verified CORS header on bootstrap wrong-scope not_found responses', async () => {
    vi.mocked(resolveCartRequestContext).mockResolvedValueOnce({
      error: 'not_found',
      merchant: MERCHANT,
      ok: false,
    });

    const response = await readCartSnapshotResponse(
      new NextRequest('https://api.usebaci.com/api/storefront/cart', {
        headers: {
          authorization: 'Bearer cp1.bootstrap.sig',
          host: 'api.usebaci.com',
          origin: 'https://ogabassey.mybaci.store',
        },
      }),
      createCartServerTimer()
    );

    expect(response.status).toBe(404);
    expect(response.headers.get('Access-Control-Allow-Origin')).toBe(
      'https://ogabassey.mybaci.store'
    );
    await expect(response.json()).resolves.toMatchObject({
      code: 'not_found',
    });
  });
});
