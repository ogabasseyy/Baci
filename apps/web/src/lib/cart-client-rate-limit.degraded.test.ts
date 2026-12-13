import { NextRequest } from 'next/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mockGetRedis = vi.hoisted(() => vi.fn<() => object | null>(() => null));
vi.mock('@/lib/redis', () => ({ getRedis: mockGetRedis }));

import {
  __resetRateLimitStoreForTesting,
  checkRateLimit,
} from '@/lib/rate-limit';

describe('checkCartClientRateLimit degraded memory fallback safety', () => {
  beforeEach(() => {
    mockGetRedis.mockReturnValue(null);
    __resetRateLimitStoreForTesting();
    vi.stubEnv('VERCEL', '1');
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    __resetRateLimitStoreForTesting();
  });

  it('bounds chat callers even without Redis and keeps unrelated traffic on the ordinary budget', async () => {
    const take = (path: string, index: number, method = 'POST') =>
      checkRateLimit(
        new NextRequest(`https://ogabassey.com/api/storefront/${path}`, {
          method,
          headers: {
            'x-real-ip': '102.89.34.99',
            'x-baci-client-credential': `22222222-2222-4222-8222-${String(index).padStart(12, '0')}`,
          },
        })
      );
    const authorize = 'chatwoot/context/authorize';
    for (let i = 0; i < 2500; i++) {
      if (!(await take(authorize, i)).allowed)
        throw new Error(`Unexpected shared denial at ${i}`);
    }
    expect(await take(authorize, 2500)).toMatchObject({
      allowed: false,
      limit: 2500,
    });
    expect((await take('cart/realtime', 1, 'GET')).allowed).toBe(true);
    expect((await take('cart/continuity', 1, 'GET')).limit).toBe(2500);
    // No blanket exception for bank calls, new routes or unsupported methods.
    for (let i = 0; i < 100; i++) await take('chatwoot/bank-verification', i);
    expect((await take('chatwoot/bank-verification', 101)).allowed).toBe(false);
    for (const credential of [undefined, 'invalid']) {
      const req = new NextRequest(
        'https://ogabassey.com/api/storefront/chatwoot/context/verify',
        {
          method: 'POST',
          headers: {
            'x-real-ip': '102.89.34.99',
            ...(credential ? { 'x-baci-client-credential': credential } : {}),
          },
        }
      );
      expect(await checkRateLimit(req)).toMatchObject({
        allowed: false,
        limit: 100,
      });
    }
    expect((await take('chatwoot/context/other', 101)).allowed).toBe(false);
    expect((await take(authorize, 101, 'GET')).allowed).toBe(false);
    expect((await take('cart/realtime', 101, 'POST')).allowed).toBe(false);
    expect((await take('chatwoot/context/delivery-options', 1)).limit).toBe(30);
  });

  it('skips per-credential and per-token memory entries when Redis is unavailable so 12,000 rotated headers cannot saturate the 10,000-entry fallback store', async () => {
    const paths = [
      '/api/storefront/cart',
      '/api/storefront/cart/bootstrap',
      '/api/storefront/cart/commands',
      '/api/storefront/cart/handoff',
      '/api/storefront/cart/handoff/redeem',
      '/api/storefront/cart/checkout',
    ];

    for (let i = 0; i < 12_000; i++) {
      const path = paths[i % paths.length];
      const isPreviewGet =
        path === '/api/storefront/cart/handoff' && i % 2 === 1;
      const uuid = `55555555-5555-4555-8555-${String(i).padStart(12, '0')}`;
      await checkRateLimit(
        new NextRequest(`https://api.usebaci.com${path}`, {
          headers: {
            ...(isPreviewGet
              ? { 'x-handoff-token': `ch1.payload-${i}.sig-${i}` }
              : { 'x-baci-client-credential': uuid }),
            'x-real-ip': '102.89.34.77',
          },
          method: isPreviewGet ? 'GET' : 'POST',
        })
      );
    }

    const attackerBlocked = await checkRateLimit(
      new NextRequest('https://api.usebaci.com/api/storefront/cart/bootstrap', {
        headers: {
          'x-baci-client-credential': '66666666-6666-4666-8666-666666666666',
          'x-real-ip': '102.89.34.77',
        },
        method: 'POST',
      })
    );
    expect(attackerBlocked.allowed).toBe(false);
    expect(attackerBlocked.limit).toBe(1_500);

    const unrelatedCaller = await checkRateLimit(
      new NextRequest('https://ogabassey.usebaci.com/api/products', {
        headers: { 'x-real-ip': '198.51.100.88' },
        method: 'GET',
      })
    );
    expect(unrelatedCaller.allowed).toBe(true);
  });

  it('falls back to standard per-IP limits when credentials are absent or on non-CGNAT cart subpaths', async () => {
    for (let attempt = 0; attempt < 20; attempt++) {
      expect(
        (
          await checkRateLimit(
            new NextRequest(
              'https://ogabassey.usebaci.com/api/storefront/cart/handoff',
              {
                headers: { 'x-real-ip': '102.89.34.100' },
                method: 'GET',
              }
            )
          )
        ).allowed
      ).toBe(true);
    }
    const blockedHandoff = await checkRateLimit(
      new NextRequest(
        'https://ogabassey.usebaci.com/api/storefront/cart/handoff',
        {
          headers: { 'x-real-ip': '102.89.34.100' },
          method: 'GET',
        }
      )
    );
    expect(blockedHandoff.allowed).toBe(false);
    expect(blockedHandoff.limit).toBe(20);

    for (let attempt = 0; attempt < 100; attempt++) {
      const uuid = `33333333-3333-4333-8333-${String(attempt).padStart(12, '0')}`;
      expect(
        (
          await checkRateLimit(
            new NextRequest(
              'https://ogabassey.usebaci.com/api/storefront/cart/account',
              {
                headers: {
                  'x-baci-client-credential': uuid,
                  'x-real-ip': '102.89.34.200',
                },
                method: 'POST',
              }
            )
          )
        ).allowed
      ).toBe(true);
    }
    for (const restrictedPath of [
      '/api/storefront/cart/account',
      '/api/storefront/cart/realtime',
      '/api/storefront/cart/session/revoke',
    ]) {
      const blockedSubpath = await checkRateLimit(
        new NextRequest(`https://ogabassey.usebaci.com${restrictedPath}`, {
          headers: {
            'x-baci-client-credential': '44444444-4444-4444-8444-444444444444',
            'x-real-ip': '102.89.34.200',
          },
          method: 'POST',
        })
      );
      expect(blockedSubpath.allowed).toBe(false);
      expect(blockedSubpath.limit).toBe(100);
    }
  });
});
