import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  authenticateApiRequest: vi.fn(),
  findCloudflareCustomHostnameByName: vi.fn(),
  getCloudflareCustomHostname: vi.fn(),
  getUserAccess: vi.fn(),
  hasPermission: vi.fn(),
  readCloudflareSaasConfig: vi.fn(),
  requireMerchantFeatureAccess: vi.fn(),
}));

vi.mock('@/lib/api-auth', () => ({
  authenticateApiRequest: (...args: unknown[]) =>
    mocks.authenticateApiRequest(...args),
  getUserAccess: (...args: unknown[]) => mocks.getUserAccess(...args),
  hasPermission: (...args: unknown[]) => mocks.hasPermission(...args),
}));

vi.mock('@/lib/cloudflare-saas', async (importOriginal) => {
  type CloudflareSaas = typeof import('@/lib/cloudflare-saas');
  const actual = await importOriginal<CloudflareSaas>();
  return {
    ...actual,
    findCloudflareCustomHostnameByName: (...args: unknown[]) =>
      mocks.findCloudflareCustomHostnameByName(...args),
    getCloudflareCustomHostname: (...args: unknown[]) =>
      mocks.getCloudflareCustomHostname(...args),
    readCloudflareSaasConfig: (...args: unknown[]) =>
      mocks.readCloudflareSaasConfig(...args),
  };
});

vi.mock('@/lib/merchant-feature-gates', () => ({
  requireMerchantFeatureAccess: (...args: unknown[]) =>
    mocks.requireMerchantFeatureAccess(...args),
}));

import { GET } from './route';

function makeSupabase(options: {
  domain?: { data: unknown; error: unknown };
  binding?: { data: unknown; error: unknown };
}) {
  return {
    from: vi.fn((table: string) => {
      if (table === 'domains') {
        return {
          select: vi.fn(() => ({
            eq: vi.fn(() => ({
              eq: vi.fn(() => ({
                maybeSingle: vi
                  .fn()
                  .mockResolvedValue(
                    options.domain ?? { data: null, error: null }
                  ),
              })),
            })),
          })),
        };
      }
      if (table === 'domain_provider_bindings') {
        return {
          select: vi.fn(() => ({
            eq: vi.fn(() => ({
              maybeSingle: vi
                .fn()
                .mockResolvedValue(
                  options.binding ?? { data: null, error: null }
                ),
            })),
          })),
        };
      }
      throw new Error(`Unexpected table: ${table}`);
    }),
  };
}

function makeRequest(domain = 'shop.example.com') {
  return new NextRequest(
    `http://localhost/api/domains/${domain}/verification`,
    { method: 'GET' }
  );
}

describe('GET /api/domains/[domain]/verification', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.getUserAccess.mockResolvedValue({ merchantId: 'merchant-1' });
    mocks.hasPermission.mockReturnValue(true);
    mocks.requireMerchantFeatureAccess.mockResolvedValue(null);
    mocks.readCloudflareSaasConfig.mockReturnValue({
      apiToken: 'cf-tok',
      zoneId: 'zone_1',
    });
  });

  it('enforces authentication (401) and settings permissions (403)', async () => {
    mocks.authenticateApiRequest.mockResolvedValueOnce({
      error: 'Unauthorized',
      supabase: null,
      user: null,
    });
    const unauth = await GET(makeRequest(), {
      params: Promise.resolve({ domain: 'shop.example.com' }),
    });
    expect(unauth.status).toBe(401);

    mocks.authenticateApiRequest.mockResolvedValueOnce({
      error: null,
      supabase: makeSupabase({}),
      user: { id: 'user-1' },
    });
    mocks.hasPermission.mockReturnValue(false);
    const forbidden = await GET(makeRequest(), {
      params: Promise.resolve({ domain: 'shop.example.com' }),
    });
    expect(forbidden.status).toBe(403);
  });

  it('returns 404 when domain is missing and 500 when database lookups fail', async () => {
    mocks.authenticateApiRequest.mockResolvedValueOnce({
      error: null,
      supabase: makeSupabase({ domain: { data: null, error: null } }),
      user: { id: 'user-1' },
    });
    const missing = await GET(makeRequest(), {
      params: Promise.resolve({ domain: 'shop.example.com' }),
    });
    expect(missing.status).toBe(404);

    mocks.authenticateApiRequest.mockResolvedValueOnce({
      error: null,
      supabase: makeSupabase({
        domain: { data: null, error: { message: 'db down' } },
      }),
      user: { id: 'user-1' },
    });
    const dbErr = await GET(makeRequest(), {
      params: Promise.resolve({ domain: 'shop.example.com' }),
    });
    expect(dbErr.status).toBe(500);
  });

  it('refreshes live Cloudflare records and falls back to persisted records on Cloudflare failure', async () => {
    const persisted = [
      {
        name: '_vercel.shop.example.com',
        purpose: 'vercel_ownership',
        status: 'pending',
        type: 'TXT',
        value: 'vc-tok-1',
      },
    ];
    const supabase = makeSupabase({
      domain: {
        data: { id: 'dom-1', domain: 'shop.example.com', status: 'pending' },
        error: null,
      },
      binding: {
        data: {
          cloudflare_hostname_id: 'cf_1',
          cloudflare_zone_id: 'zone_1',
          hostname: 'shop.example.com',
          lifecycle_state: 'pending_verification',
          provider_verification_records: persisted,
        },
        error: null,
      },
    });

    mocks.authenticateApiRequest.mockResolvedValue({
      error: null,
      supabase,
      user: { id: 'user-1' },
    });
    mocks.getCloudflareCustomHostname.mockResolvedValueOnce({
      hostname: 'shop.example.com',
      id: 'cf_1',
      ownership_verification: {
        name: '_cf-custom-hostname.shop.example.com',
        type: 'txt',
        value: 'cf-live-tok',
      },
      ssl: { status: 'pending_validation' },
      status: 'pending',
    });

    const liveRes = await GET(makeRequest(), {
      params: Promise.resolve({ domain: 'shop.example.com' }),
    });
    const liveBody = await liveRes.json();
    expect(liveRes.status).toBe(200);
    expect(liveBody.verificationRecords).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          purpose: 'cloudflare_ownership',
          value: 'cf-live-tok',
        }),
        expect.objectContaining({
          purpose: 'vercel_ownership',
          value: 'vc-tok-1',
        }),
      ])
    );

    mocks.getCloudflareCustomHostname.mockRejectedValueOnce(
      new Error('cf timeout')
    );
    const fallbackRes = await GET(makeRequest(), {
      params: Promise.resolve({ domain: 'shop.example.com' }),
    });
    const fallbackBody = await fallbackRes.json();
    expect(fallbackRes.status).toBe(200);
    expect(fallbackBody.verificationRecords).toEqual([
      {
        name: 'shop.example.com',
        purpose: 'routing',
        status: 'pending',
        type: 'CNAME',
        value: 'customers.usebaci.com',
      },
      ...persisted,
    ]);
  });
});
