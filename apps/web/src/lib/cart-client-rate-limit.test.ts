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

  it('admits 500 distinct CGNAT shoppers through the complete flow (OPTIONS preflights, bootstrap, create, handoff POST, credentialless preview GET, and redeem POST) behind one shared IP', async () => {
    const sharedCgnatIp = '102.89.34.12';
    for (let shopper = 0; shopper < 500; shopper++) {
      const uuid = `00000000-0000-4000-8000-${String(shopper).padStart(12, '0')}`;
      const token = `ch1.payload-${shopper}.signature-${shopper}`;

      for (const preflightPath of [
        '/api/storefront/cart/bootstrap',
        '/api/storefront/cart',
        '/api/storefront/cart/commands',
        '/api/storefront/cart/handoff',
      ]) {
        expect(
          await runApiSecurityStage(
            new NextRequest(`https://api.usebaci.com${preflightPath}`, {
              method: 'OPTIONS',
              headers: {
                'access-control-request-method': 'POST',
                origin: 'https://ogabassey.mybaci.store',
                'x-real-ip': sharedCgnatIp,
              },
            }),
            getApiSecurityContext(preflightPath, 'api.usebaci.com', 'OPTIONS')
          )
        ).toBeNull();
      }

      expect(
        await runApiSecurityStage(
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
        )
      ).toBeNull();

      expect(
        await runApiSecurityStage(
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
          getApiSecurityContext(
            '/api/storefront/cart',
            'api.usebaci.com',
            'POST'
          )
        )
      ).toBeNull();

      expect(
        await runApiSecurityStage(
          new NextRequest(
            'https://api.usebaci.com/api/storefront/cart/handoff',
            {
              method: 'POST',
              headers: {
                authorization: 'Bearer cp1.payload.signature',
                'content-type': 'application/json',
                origin: 'https://ogabassey.mybaci.store',
                'x-baci-client-credential': uuid,
                'x-real-ip': sharedCgnatIp,
              },
            }
          ),
          getApiSecurityContext(
            '/api/storefront/cart/handoff',
            'api.usebaci.com',
            'POST'
          )
        )
      ).toBeNull();

      expect(
        await runApiSecurityStage(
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
        )
      ).toBeNull();

      expect(
        await runApiSecurityStage(
          new NextRequest(
            'https://ogabassey.usebaci.com/api/storefront/cart/handoff/redeem',
            {
              method: 'POST',
              headers: {
                'content-type': 'application/json',
                origin: 'https://ogabassey.usebaci.com',
                'x-baci-client-credential': uuid,
                'x-real-ip': sharedCgnatIp,
              },
            }
          ),
          getApiSecurityContext(
            '/api/storefront/cart/handoff/redeem',
            'ogabassey.usebaci.com',
            'POST'
          )
        )
      ).toBeNull();
    }

    const noisyShopper = '11111111-1111-4111-8111-111111111111';
    for (let attempt = 0; attempt < 100; attempt++) {
      expect(
        (
          await checkRateLimit(
            new NextRequest('https://api.usebaci.com/api/storefront/cart', {
              method: 'POST',
              headers: {
                'x-baci-client-credential': noisyShopper,
                'x-real-ip': sharedCgnatIp,
              },
            })
          )
        ).allowed
      ).toBe(true);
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
    for (let index = 0; index < 1_500; index++) {
      const uuid = `00000000-0000-4000-8000-${String(index).padStart(12, '0')}`;
      expect(
        (
          await checkRateLimit(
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
          )
        ).allowed
      ).toBe(true);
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
    expect(blocked.limit).toBe(1_500);
  });

  it('falls back to the standard 20/min per-IP bucket when credential and handoff token are missing or malformed', async () => {
    for (let attempt = 0; attempt < 20; attempt++) {
      expect(
        (
          await checkRateLimit(
            new NextRequest(
              'https://ogabassey.usebaci.com/api/storefront/cart/handoff',
              {
                method: 'GET',
                headers: { 'x-real-ip': '102.89.34.100' },
              }
            )
          )
        ).allowed
      ).toBe(true);
    }
    const blocked = await checkRateLimit(
      new NextRequest(
        'https://ogabassey.usebaci.com/api/storefront/cart/handoff',
        {
          method: 'GET',
          headers: { 'x-real-ip': '102.89.34.100' },
        }
      )
    );
    expect(blocked.allowed).toBe(false);
    expect(blocked.limit).toBe(20);
  });

  it('keeps non-CGNAT cart subpaths on the standard per-IP bucket even when rotating valid credentials are supplied', async () => {
    for (let attempt = 0; attempt < 100; attempt++) {
      const uuid = `33333333-3333-4333-8333-${String(attempt).padStart(12, '0')}`;
      expect(
        (
          await checkRateLimit(
            new NextRequest(
              'https://ogabassey.usebaci.com/api/storefront/cart/account',
              {
                method: 'POST',
                headers: {
                  'x-baci-client-credential': uuid,
                  'x-real-ip': '102.89.34.200',
                },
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
      const blocked = await checkRateLimit(
        new NextRequest(`https://ogabassey.usebaci.com${restrictedPath}`, {
          method: 'POST',
          headers: {
            'x-baci-client-credential': '44444444-4444-4444-8444-444444444444',
            'x-real-ip': '102.89.34.200',
          },
        })
      );
      expect(blocked.allowed).toBe(false);
      expect(blocked.limit).toBe(100);
    }
  });
});
