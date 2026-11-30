import { NextRequest } from 'next/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  getApiSecurityContext,
  runApiSecurityStage,
} from '@/lib/proxy/api-security';
import {
  __resetRateLimitStoreForTesting,
  checkRateLimit,
} from '@/lib/rate-limit';

describe('checkCartClientRateLimit via checkRateLimit', () => {
  beforeEach(() => {
    __resetRateLimitStoreForTesting();
    vi.stubEnv('VERCEL', '1');
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    __resetRateLimitStoreForTesting();
  });

  it('admits 500 distinct CGNAT shoppers through runApiSecurityStage across OPTIONS preflights, bootstrap, and cart creation behind one shared IP while preserving per-credential 100/min limits', async () => {
    const sharedCgnatIp = '102.89.34.12';
    for (let shopper = 0; shopper < 500; shopper++) {
      const uuid = `00000000-0000-4000-8000-${String(shopper).padStart(12, '0')}`;
      for (const preflightPath of [
        '/api/storefront/cart/bootstrap',
        '/api/storefront/cart',
        '/api/storefront/cart/commands',
        '/api/storefront/cart/handoff',
      ]) {
        const preflightStage = await runApiSecurityStage(
          new NextRequest(`https://api.usebaci.com${preflightPath}`, {
            method: 'OPTIONS',
            headers: {
              'access-control-request-method': 'POST',
              origin: 'https://ogabassey.mybaci.store',
              'x-real-ip': sharedCgnatIp,
            },
          }),
          getApiSecurityContext(preflightPath, 'api.usebaci.com', 'OPTIONS')
        );
        expect(preflightStage).toBeNull();
      }

      const bootstrapStage = await runApiSecurityStage(
        new NextRequest(
          'https://api.usebaci.com/api/storefront/cart/bootstrap',
          {
            method: 'POST',
            headers: {
              'content-type': 'application/json',
              origin: 'https://ogabassey.mybaci.store',
              'x-baci-client-credential': uuid,
              'x-real-ip': sharedCgnatIp,
            },
          }
        ),
        getApiSecurityContext(
          '/api/storefront/cart/bootstrap',
          'api.usebaci.com',
          'POST'
        )
      );
      expect(bootstrapStage).toBeNull();

      const createStage = await runApiSecurityStage(
        new NextRequest('https://api.usebaci.com/api/storefront/cart', {
          method: 'POST',
          headers: {
            authorization: 'Bearer cp1.payload.signature',
            'content-type': 'application/json',
            origin: 'https://ogabassey.mybaci.store',
            'x-baci-client-credential': uuid,
            'x-real-ip': sharedCgnatIp,
          },
        }),
        getApiSecurityContext('/api/storefront/cart', 'api.usebaci.com', 'POST')
      );
      expect(createStage).toBeNull();
    }

    const noisyShopper = '11111111-1111-4111-8111-111111111111';
    for (let attempt = 0; attempt < 100; attempt++) {
      const res = await checkRateLimit(
        new NextRequest('https://api.usebaci.com/api/storefront/cart', {
          method: 'POST',
          headers: {
            'x-baci-client-credential': noisyShopper,
            'x-real-ip': sharedCgnatIp,
          },
        })
      );
      expect(res.allowed).toBe(true);
    }
    const overShopperLimit = await checkRateLimit(
      new NextRequest('https://api.usebaci.com/api/storefront/cart', {
        method: 'POST',
        headers: {
          'x-baci-client-credential': noisyShopper,
          'x-real-ip': sharedCgnatIp,
        },
      })
    );
    expect(overShopperLimit.allowed).toBe(false);
    expect(overShopperLimit.limit).toBe(100);
  });

  it('enforces the distributed per-IP aggregate ceiling across rotating credentials and ignores spoofed x-forwarded-for', async () => {
    vi.unstubAllEnvs();
    for (let index = 0; index < 600; index++) {
      const uuid = `00000000-0000-4000-8000-${String(index).padStart(12, '0')}`;
      const result = await checkRateLimit(
        new NextRequest(
          'https://api.usebaci.com/api/storefront/cart/bootstrap',
          {
            method: 'POST',
            headers: {
              'x-baci-client-credential': uuid,
              'x-forwarded-for': `203.0.113.${index % 250}`,
            },
          }
        )
      );
      expect(result.allowed).toBe(true);
    }

    const blocked = await checkRateLimit(
      new NextRequest('https://api.usebaci.com/api/storefront/cart/bootstrap', {
        method: 'POST',
        headers: {
          'x-baci-client-credential': '22222222-2222-4222-8222-222222222222',
          'x-forwarded-for': '198.51.100.99',
        },
      })
    );
    expect(blocked.allowed).toBe(false);
    expect(blocked.limit).toBe(600);
  });

  it('falls back to the standard per-IP bucket when x-baci-client-credential is missing or malformed', async () => {
    for (let attempt = 0; attempt < 20; attempt++) {
      const res = await checkRateLimit(
        new NextRequest(
          'https://api.usebaci.com/api/storefront/cart/bootstrap',
          {
            method: 'POST',
            headers: {
              'x-baci-client-credential': 'not-a-uuid',
              'x-real-ip': '192.0.2.88',
            },
          }
        )
      );
      expect(res.allowed).toBe(true);
    }
    const blocked = await checkRateLimit(
      new NextRequest('https://api.usebaci.com/api/storefront/cart/bootstrap', {
        method: 'POST',
        headers: {
          'x-baci-client-credential': 'not-a-uuid',
          'x-real-ip': '192.0.2.88',
        },
      })
    );
    expect(blocked.allowed).toBe(false);
    expect(blocked.limit).toBe(20);
  });

  it('admits 500 credentialless CGNAT shoppers loading GET /api/storefront/cart/handoff previews via x-handoff-token while keeping tokenless probes at 20/min', async () => {
    const sharedCgnatIp = '102.89.34.99';
    for (let shopper = 0; shopper < 500; shopper++) {
      const token = `ch1.payload-${shopper}.signature-${shopper}`;
      const previewStage = await runApiSecurityStage(
        new NextRequest(
          'https://ogabassey.usebaci.com/api/storefront/cart/handoff?handoff_id=00000000-0000-4000-8000-000000000001',
          {
            method: 'GET',
            headers: {
              'x-handoff-token': token,
              'x-real-ip': sharedCgnatIp,
            },
          }
        ),
        getApiSecurityContext(
          '/api/storefront/cart/handoff',
          'ogabassey.usebaci.com',
          'GET'
        )
      );
      expect(previewStage).toBeNull();
    }

    const tokenlessIp = '102.89.34.100';
    for (let attempt = 0; attempt < 20; attempt++) {
      const ok = await checkRateLimit(
        new NextRequest(
          'https://ogabassey.usebaci.com/api/storefront/cart/handoff',
          {
            method: 'GET',
            headers: { 'x-real-ip': tokenlessIp },
          }
        )
      );
      expect(ok.allowed).toBe(true);
    }
    const tokenlessBlocked = await checkRateLimit(
      new NextRequest(
        'https://ogabassey.usebaci.com/api/storefront/cart/handoff',
        {
          method: 'GET',
          headers: { 'x-real-ip': tokenlessIp },
        }
      )
    );
    expect(tokenlessBlocked.allowed).toBe(false);
    expect(tokenlessBlocked.limit).toBe(20);
  });
});
