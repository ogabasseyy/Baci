import type { SupabaseClient } from '@supabase/supabase-js';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  after: vi.fn(),
  createDomainLifecycleWriter: vi.fn(),
  findCloudflareCustomHostnameByName: vi.fn(),
  getCloudflareCustomHostname: vi.fn(),
  probeStorefrontRouting: vi.fn(),
  purgeVercelStorefrontPublicationCache: vi.fn(),
  readCloudflareSaasConfig: vi.fn(),
  revalidateMerchantFeed: vi.fn(),
  revalidateTag: vi.fn(),
  triggerDomainEdgeConfigSync: vi.fn(),
  vercelVerifyDomain: vi.fn(),
}));

vi.mock('next/cache', () => ({
  revalidateTag: (...args: unknown[]) => mocks.revalidateTag(...args),
}));

vi.mock('next/server', async (importOriginal) => {
  type NextServer = typeof import('next/server');
  const actual = await importOriginal<NextServer>();
  return { ...actual, after: mocks.after };
});

vi.mock('@/lib/cache-revalidation', () => ({
  revalidateMerchantFeed: (...args: unknown[]) =>
    mocks.revalidateMerchantFeed(...args),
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

vi.mock('@/lib/domain-lifecycle-writer', () => ({
  createDomainLifecycleWriter: (...args: unknown[]) =>
    mocks.createDomainLifecycleWriter(...args),
}));

vi.mock('@/lib/domain-saas-orchestrator', () => ({
  probeStorefrontRouting: (...args: unknown[]) =>
    mocks.probeStorefrontRouting(...args),
}));

vi.mock('@/lib/edge-config-sync', () => ({
  triggerDomainEdgeConfigSync: (...args: unknown[]) =>
    mocks.triggerDomainEdgeConfigSync(...args),
}));

vi.mock('@/lib/vercel', () => ({
  vercel: {
    verifyDomain: (...args: unknown[]) => mocks.vercelVerifyDomain(...args),
  },
}));

vi.mock('@/lib/vercel-storefront-publication-cache', () => ({
  purgeVercelStorefrontPublicationCache: (...args: unknown[]) =>
    mocks.purgeVercelStorefrontPublicationCache(...args),
}));

import {
  handleSaasDomainVerification,
  type SaasVerifyBindingRow,
} from './saas-verify-handler';

const BASE_BINDING: SaasVerifyBindingRow = {
  cloudflare_hostname_id: 'cf_host_1',
  cloudflare_zone_id: 'zone_1',
  domain_id: 'dom-1',
  hostname: 'shop.example.com',
  id: 'binding-1',
  lifecycle_state: 'pending_verification',
  provider_verification_records: [],
};

function makeSupabase(slug: string | null = 'ogabassey'): SupabaseClient {
  return {
    from: vi.fn(() => ({
      select: vi.fn(() => ({
        eq: vi.fn(() => ({
          maybeSingle: vi.fn().mockResolvedValue({
            data: slug ? { slug } : null,
            error: null,
          }),
        })),
      })),
    })),
  } as unknown as SupabaseClient;
}

describe('handleSaasDomainVerification', () => {
  const writer = {
    advanceToVerifyingRouting: vi.fn(),
    commitDomainActive: vi.fn(),
    withdrawVerifyingRouting: vi.fn(),
  };

  beforeEach(() => {
    vi.clearAllMocks();
    mocks.readCloudflareSaasConfig.mockReturnValue({
      apiToken: 'cf-tok',
      zoneId: 'zone_1',
    });
    mocks.createDomainLifecycleWriter.mockReturnValue(writer);
    mocks.getCloudflareCustomHostname.mockResolvedValue({
      hostname: 'shop.example.com',
      id: 'cf_host_1',
      ssl: { status: 'active' },
      status: 'active',
    });
    mocks.vercelVerifyDomain.mockResolvedValue({ verified: true });
    mocks.triggerDomainEdgeConfigSync.mockResolvedValue(true);
    mocks.purgeVercelStorefrontPublicationCache.mockResolvedValue({
      ok: true,
      reason: 'deleted',
    });
    writer.advanceToVerifyingRouting.mockResolvedValue(undefined);
    writer.commitDomainActive.mockResolvedValue(undefined);
    writer.withdrawVerifyingRouting.mockResolvedValue(undefined);
  });

  it('activates the domain when Cloudflare, Vercel, and the live routing probe succeed', async () => {
    mocks.probeStorefrontRouting.mockResolvedValue({ ok: true, status: 200 });

    const res = await handleSaasDomainVerification({
      bindingRow: BASE_BINDING,
      domainId: 'dom-1',
      getVerificationErrorMessage: () => 'err',
      merchantId: 'merchant-1',
      supabase: makeSupabase('ogabassey'),
    });
    const body = await res.json();

    expect(res.status).toBe(200);
    expect(body.verified).toBe(true);
    expect(body.lifecycleState).toBe('active');
    expect(writer.advanceToVerifyingRouting).toHaveBeenCalledWith(
      'dom-1',
      expect.any(String)
    );
    expect(mocks.probeStorefrontRouting).toHaveBeenCalledWith(
      'shop.example.com',
      'ogabassey'
    );
    expect(mocks.purgeVercelStorefrontPublicationCache).toHaveBeenCalledWith(
      expect.arrayContaining(['ph:shop.example.com']),
      { mode: 'delete' }
    );
    expect(writer.commitDomainActive).toHaveBeenCalledWith(
      'dom-1',
      expect.any(String)
    );
    expect(writer.withdrawVerifyingRouting).not.toHaveBeenCalled();
    expect(mocks.revalidateMerchantFeed).toHaveBeenCalledWith('merchant-1');
    expect(mocks.triggerDomainEdgeConfigSync).toHaveBeenCalledTimes(2);
  });

  it('withdraws verifying_routing and hard-expires lookup caches when the routing probe fails', async () => {
    mocks.probeStorefrontRouting.mockResolvedValue({
      ok: false,
      status: 404,
      error: 'Routing probe returned HTTP 404',
    });

    const res = await handleSaasDomainVerification({
      bindingRow: BASE_BINDING,
      domainId: 'dom-1',
      getVerificationErrorMessage: () => 'err',
      merchantId: 'merchant-1',
      supabase: makeSupabase('ogabassey'),
    });
    const body = await res.json();

    expect(res.status).toBe(502);
    expect(body.verified).toBe(false);
    expect(body.lifecycleState).toBe('pending_verification');
    expect(writer.withdrawVerifyingRouting).toHaveBeenCalledWith(
      'dom-1',
      expect.any(String)
    );
    expect(writer.commitDomainActive).not.toHaveBeenCalled();
    expect(mocks.revalidateTag).toHaveBeenCalledWith(
      expect.stringContaining('shop.example.com'),
      { expire: 0 }
    );
  });

  it('withdraws verifying_routing without probing when cache eviction fails', async () => {
    mocks.purgeVercelStorefrontPublicationCache.mockResolvedValueOnce({
      ok: false,
      reason: 'request_failed',
    });

    const res = await handleSaasDomainVerification({
      bindingRow: BASE_BINDING,
      domainId: 'dom-1',
      getVerificationErrorMessage: () => 'err',
      merchantId: 'merchant-1',
      supabase: makeSupabase('ogabassey'),
    });
    const body = await res.json();

    expect(res.status).toBe(502);
    expect(body.verified).toBe(false);
    expect(body.lifecycleState).toBe('pending_verification');
    expect(mocks.probeStorefrontRouting).not.toHaveBeenCalled();
    expect(writer.withdrawVerifyingRouting).toHaveBeenCalledWith(
      'dom-1',
      expect.any(String)
    );
    expect(writer.commitDomainActive).not.toHaveBeenCalled();
  });

  it('returns 503 when the SaaS lifecycle service is unavailable and propagates writer rejections', async () => {
    mocks.createDomainLifecycleWriter.mockReturnValueOnce(null);
    const unavailable = await handleSaasDomainVerification({
      bindingRow: BASE_BINDING,
      domainId: 'dom-1',
      getVerificationErrorMessage: () => 'err',
      merchantId: 'merchant-1',
      supabase: makeSupabase('ogabassey'),
    });
    expect(unavailable.status).toBe(503);

    writer.advanceToVerifyingRouting.mockRejectedValueOnce(
      new Error('writer unavailable')
    );
    await expect(
      handleSaasDomainVerification({
        bindingRow: BASE_BINDING,
        domainId: 'dom-1',
        getVerificationErrorMessage: () => 'err',
        merchantId: 'merchant-1',
        supabase: makeSupabase('ogabassey'),
      })
    ).rejects.toThrow('writer unavailable');
  });
});
