import { afterEach, describe, expect, it, vi } from 'vitest';
import { proxyPlatformOriginRequest } from './origin-proxy';
import type { TenantEdgeDescriptor } from './tenant-routing';

const TENANT: TenantEdgeDescriptor = {
  merchantId: '11111111-1111-4111-8111-111111111111',
  merchantSlug: 'orbit-gadgets',
  mode: 'full-code',
  scriptName: 'sf_orbit_1',
  buildDigest: 'a'.repeat(64),
  claimedRoutes: ['/'],
  edgeSwitchedAtMs: null,
};

const BASE_ENV = {
  BACI_ORIGIN_URL: 'https://usebaci.com',
  BACI_PLATFORM_ROOT_DOMAIN: 'usebaci.com',
  BACI_ISOLATED_STORE_DOMAIN: 'mybaci.store',
  BACI_PREVIEW_DOMAIN: 'baci-preview.com',
  EDGE_PROXY_SHARED_SECRET: 's'.repeat(32),
};

afterEach(() => {
  vi.restoreAllMocks();
});

describe('proxyPlatformOriginRequest', () => {
  it('fails closed with 500 when EDGE_PROXY_SHARED_SECRET is short and returns 413 when body exceeds 256 KiB', async () => {
    const req = new Request('https://orbit.example/blog');
    const missingSecret = await proxyPlatformOriginRequest(
      req,
      new URL(req.url),
      TENANT,
      { ...BASE_ENV, EDGE_PROXY_SHARED_SECRET: 'short' },
      "default-src 'none'",
      false
    );
    expect(missingSecret.status).toBe(500);

    const bigReq = new Request('https://orbit.example/api/forms/submit', {
      method: 'POST',
      body: new Uint8Array(262_145),
    });
    const tooLarge = await proxyPlatformOriginRequest(
      bigReq,
      new URL(bigReq.url),
      TENANT,
      BASE_ENV,
      "default-src 'none'",
      false
    );
    expect(tooLarge.status).toBe(413);
  });
});
