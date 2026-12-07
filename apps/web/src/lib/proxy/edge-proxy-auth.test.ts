import { NextRequest } from 'next/server';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/rate-limit', () => ({
  checkRateLimit: vi.fn(),
  createRateLimitResponse: vi.fn(() => new Response(null, { status: 429 })),
}));
vi.mock('@/lib/slug-alias-cache', () => ({ getCurrentSlugForAlias: vi.fn() }));
vi.mock('@/lib/reverse-domain-cache', () => ({
  isRecentlyUnmappedCustomDomain: vi.fn().mockReturnValue(true),
}));
type HostModule = typeof import('./host');

vi.mock('./host', async (importOriginal) => {
  const actual = await importOriginal<HostModule>();
  return {
    ...actual,
    getSlugForOriginCustomDomain: vi.fn().mockResolvedValue(null),
  };
});

import {
  getClientIdentifier,
  getRateLimitBucketKey,
  getTrustedClientIdentifier,
} from '@/lib/rate-limit-client';
import { getApiSecurityContext, runApiSecurityStage } from './api-security';
import { isAllowedVerifiedEdgeProxiedOrigin } from './edge-proxied-origin';
import {
  getVerifiedEdgeVisitorIp,
  hasVerifiedEdgeProxyToken,
} from './edge-proxy-auth';

const SECRET = 's'.repeat(32);

afterEach(() => {
  vi.unstubAllEnvs();
  vi.clearAllMocks();
});

describe('edge-proxy-auth & cross-zone Row 6 / visitor IP preservation', () => {
  it('admits verified Row 6 isolated-storefront Origin even when cached as unmapped custom domain, while blocking unauthenticated or mismatched-slug callers', async () => {
    vi.stubEnv('STOREFRONT_EDGE_PROXY_SECRET', SECRET);

    const verifiedReq = new NextRequest(
      'https://orbit-gadgets.usebaci.com/api/forms/submit',
      {
        method: 'POST',
        headers: {
          origin: 'https://orbit-gadgets.mybaci.store',
          'content-type': 'application/json',
          'x-baci-edge-proxy-token': SECRET,
        },
      }
    );
    expect(hasVerifiedEdgeProxyToken(verifiedReq)).toBe(true);
    expect(
      isAllowedVerifiedEdgeProxiedOrigin(
        verifiedReq,
        'https://orbit-gadgets.mybaci.store',
        '/api/forms/submit'
      )
    ).toBe(true);
    expect(
      await runApiSecurityStage(
        verifiedReq,
        getApiSecurityContext(
          '/api/forms/submit',
          'orbit-gadgets.usebaci.com',
          'POST'
        )
      )
    ).toBeNull();

    // Unauthenticated direct request with same Origin fails closed (403)
    const unauthReq = new NextRequest(
      'https://orbit-gadgets.usebaci.com/api/forms/submit',
      {
        method: 'POST',
        headers: {
          origin: 'https://orbit-gadgets.mybaci.store',
          'content-type': 'application/json',
        },
      }
    );
    expect(
      (
        await runApiSecurityStage(
          unauthReq,
          getApiSecurityContext(
            '/api/forms/submit',
            'orbit-gadgets.usebaci.com',
            'POST'
          )
        )
      )?.status
    ).toBe(403);

    // Cross-tenant slug mismatch fails closed even with valid proxy token
    const mismatchReq = new NextRequest(
      'https://orbit-gadgets.usebaci.com/api/newsletter/subscribe',
      {
        method: 'POST',
        headers: {
          origin: 'https://other-store.mybaci.store',
          'content-type': 'application/json',
          'x-baci-edge-proxy-token': SECRET,
        },
      }
    );
    expect(
      (
        await runApiSecurityStage(
          mismatchReq,
          getApiSecurityContext(
            '/api/newsletter/subscribe',
            'orbit-gadgets.usebaci.com',
            'POST'
          )
        )
      )?.status
    ).toBe(403);

    // Non-Row-6 endpoint (/api/orders) is never admitted for *.mybaci.store Origin
    const ordersReq = new NextRequest(
      'https://orbit-gadgets.usebaci.com/api/orders',
      {
        method: 'POST',
        headers: {
          origin: 'https://orbit-gadgets.mybaci.store',
          'content-type': 'application/json',
          'x-baci-edge-proxy-token': SECRET,
        },
      }
    );
    expect(
      (
        await runApiSecurityStage(
          ordersReq,
          getApiSecurityContext(
            '/api/orders',
            'orbit-gadgets.usebaci.com',
            'POST'
          )
        )
      )?.status
    ).toBe(403);
  });

  it('prefers verified x-baci-edge-visitor-ip over Cloudflare cross-zone 2a06:98c0:3600::103 and ignores spoofed headers without proxy token', () => {
    vi.stubEnv('VERCEL', '1');
    vi.stubEnv('STOREFRONT_EDGE_PROXY_SECRET', SECRET);

    const proxiedIpv6 = new NextRequest(
      'https://orbit-gadgets.usebaci.com/api/events',
      {
        headers: {
          'x-baci-edge-proxy-token': SECRET,
          'x-baci-edge-visitor-ip': '2001:db8::42',
          'cf-connecting-ip': '2a06:98c0:3600::103',
          'cf-ray': 'a509c917eae1b920-AMS',
          'x-real-ip': '172.68.1.20',
        },
      }
    );
    expect(getVerifiedEdgeVisitorIp(proxiedIpv6)).toBe('2001:db8::42');
    expect(getClientIdentifier(proxiedIpv6)).toBe('2001:db8::42');
    expect(getRateLimitBucketKey(proxiedIpv6)).toBe('2001:db8:0:0::/64');
    expect(getTrustedClientIdentifier(proxiedIpv6)).toBe('2001:db8:0:0::/64');

    // Spoofed x-baci-edge-visitor-ip without valid proxy token is ignored
    const spoofed = new NextRequest(
      'https://orbit-gadgets.usebaci.com/api/events',
      {
        headers: {
          'x-baci-edge-visitor-ip': '198.51.100.77',
          'cf-connecting-ip': '203.0.113.9',
          'cf-ray': 'a509c917eae1b920-AMS',
          'x-real-ip': '172.68.1.20',
        },
      }
    );
    expect(getVerifiedEdgeVisitorIp(spoofed)).toBeNull();
    expect(getClientIdentifier(spoofed)).toBe('203.0.113.9');
  });
});
