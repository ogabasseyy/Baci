import { NextRequest } from 'next/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  EDGE_PROXIED_ROW6_API_PATHS,
  isAllowedVerifiedEdgeProxiedOrigin,
} from './edge-proxied-origin';

const SECRET = 's'.repeat(32);

afterEach(() => {
  vi.unstubAllEnvs();
});

describe('edge-proxied-origin', () => {
  it('allows verified isolated-storefront Origin only on Row 6 paths with matching tenant subdomain', () => {
    vi.stubEnv('STOREFRONT_EDGE_PROXY_SECRET', SECRET);

    for (const pathname of EDGE_PROXIED_ROW6_API_PATHS) {
      const req = new NextRequest(`https://orbit.usebaci.com${pathname}`, {
        method: 'POST',
        headers: { 'x-baci-edge-proxy-token': SECRET },
      });
      expect(
        isAllowedVerifiedEdgeProxiedOrigin(
          req,
          'https://orbit.mybaci.store',
          pathname
        )
      ).toBe(true);
    }

    const mismatchReq = new NextRequest(
      'https://orbit.usebaci.com/api/forms/submit',
      {
        method: 'POST',
        headers: { 'x-baci-edge-proxy-token': SECRET },
      }
    );
    expect(
      isAllowedVerifiedEdgeProxiedOrigin(
        mismatchReq,
        'https://other.mybaci.store',
        '/api/forms/submit'
      )
    ).toBe(false);
    expect(
      isAllowedVerifiedEdgeProxiedOrigin(
        mismatchReq,
        'http://orbit.mybaci.store',
        '/api/forms/submit'
      )
    ).toBe(false);
  });
});
