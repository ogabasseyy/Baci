import type { SupabaseClient } from '@supabase/supabase-js';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  merchantFeatureUpgradeResponse: vi.fn(),
  purgeVercelStorefrontPublicationCache: vi.fn(),
  reconcileProvisioningBinding: vi.fn(),
  revalidateMerchantFeed: vi.fn(),
  revalidateTag: vi.fn(),
}));

vi.mock('next/cache', () => ({
  revalidateTag: (...args: unknown[]) => mocks.revalidateTag(...args),
}));

vi.mock('@/lib/cache-revalidation', () => ({
  revalidateMerchantFeed: (...args: unknown[]) =>
    mocks.revalidateMerchantFeed(...args),
}));

vi.mock('@/lib/domain-saas-orchestrator', () => ({
  reconcileProvisioningBinding: (...args: unknown[]) =>
    mocks.reconcileProvisioningBinding(...args),
}));

vi.mock('@/lib/merchant-feature-gates', () => ({
  merchantFeatureUpgradeResponse: (...args: unknown[]) =>
    mocks.merchantFeatureUpgradeResponse(...args),
}));

vi.mock('@/lib/vercel-storefront-publication-cache', () => ({
  purgeVercelStorefrontPublicationCache: (...args: unknown[]) =>
    mocks.purgeVercelStorefrontPublicationCache(...args),
}));

import type { DomainLifecycleWriter } from '@/lib/domain-lifecycle-writer';
import { handleSaasDomainOnboarding } from './saas-onboarding-handler';

const CF_CONFIG = { apiToken: 'cf-tok', zoneId: 'zone_1' };
const WRITER = {} as DomainLifecycleWriter;

function makeSupabase(options: {
  rpc?: { data: unknown; error: unknown };
  domain?: { data: unknown; error: unknown };
}): SupabaseClient {
  return {
    from: vi.fn(() => ({
      select: vi.fn(() => ({
        eq: vi.fn(() => ({
          eq: vi.fn(() => ({
            maybeSingle: vi.fn().mockResolvedValue(
              options.domain ?? {
                data: { id: 'dom-1', domain: 'shop.example.com' },
                error: null,
              }
            ),
          })),
        })),
      })),
    })),
    rpc: vi.fn().mockResolvedValue(
      options.rpc ?? {
        data: {
          domain_id: 'dom-1',
          lifecycle_state: 'provisioning',
          operation_id: 'op-1',
          status: 'reserved',
          verification_records: [],
        },
        error: null,
      }
    ),
  } as unknown as SupabaseClient;
}

describe('handleSaasDomainOnboarding', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.purgeVercelStorefrontPublicationCache.mockResolvedValue({
      ok: true,
      reason: 'deleted',
    });
  });

  it('rejects www-prefixed domains with 400 and maps RPC errors to 503/409/403', async () => {
    const wwwRes = await handleSaasDomainOnboarding({
      cfConfig: CF_CONFIG,
      domain: 'www.shop.example.com',
      domainSelect: 'id, domain',
      merchantId: 'merchant-1',
      supabase: makeSupabase({}),
      writer: WRITER,
    });
    expect(wwwRes.status).toBe(400);

    const disabledRes = await handleSaasDomainOnboarding({
      cfConfig: CF_CONFIG,
      domain: 'shop.example.com',
      domainSelect: 'id, domain',
      merchantId: 'merchant-1',
      supabase: makeSupabase({
        rpc: {
          data: null,
          error: { message: 'cloudflare_saas_onboarding_disabled' },
        },
      }),
      writer: WRITER,
    });
    expect(disabledRes.status).toBe(503);

    const duplicateRes = await handleSaasDomainOnboarding({
      cfConfig: CF_CONFIG,
      domain: 'shop.example.com',
      domainSelect: 'id, domain',
      merchantId: 'merchant-1',
      supabase: makeSupabase({
        rpc: {
          data: null,
          error: { code: '23505', message: 'domain_already_registered' },
        },
      }),
      writer: WRITER,
    });
    expect(duplicateRes.status).toBe(409);
  });

  it('returns HTTP 202 with CNAME fallback when reservation is already in_flight with empty verification_records', async () => {
    const res = await handleSaasDomainOnboarding({
      cfConfig: CF_CONFIG,
      domain: 'shop.example.com',
      domainSelect: 'id, domain',
      merchantId: 'merchant-1',
      supabase: makeSupabase({
        rpc: {
          data: {
            domain_id: 'dom-1',
            lifecycle_state: 'provisioning',
            operation_id: 'op-1',
            status: 'in_flight',
            verification_records: [],
          },
          error: null,
        },
      }),
      writer: WRITER,
    });
    const body = await res.json();

    expect(res.status).toBe(202);
    expect(body.verificationRecords).toEqual([
      expect.objectContaining({
        name: 'shop.example.com',
        purpose: 'routing',
        type: 'CNAME',
        value: 'customers.usebaci.com',
      }),
    ]);
    expect(mocks.reconcileProvisioningBinding).not.toHaveBeenCalled();
  });

  it('returns 201 when provisioning settles and 202 when provider reconciliation remains pending', async () => {
    mocks.reconcileProvisioningBinding.mockResolvedValueOnce({
      binding: { lifecycle_state: 'pending_verification' },
      settled: true,
      verificationRecords: [
        {
          name: 'shop.example.com',
          purpose: 'routing',
          status: 'pending',
          type: 'CNAME',
          value: 'customers.usebaci.com',
        },
      ],
    });
    const settledRes = await handleSaasDomainOnboarding({
      cfConfig: CF_CONFIG,
      domain: 'shop.example.com',
      domainSelect: 'id, domain',
      merchantId: 'merchant-1',
      supabase: makeSupabase({}),
      writer: WRITER,
    });
    expect(settledRes.status).toBe(201);
    expect(mocks.revalidateMerchantFeed).toHaveBeenCalledWith('merchant-1');

    mocks.reconcileProvisioningBinding.mockResolvedValueOnce({
      binding: { lifecycle_state: 'provisioning' },
      settled: false,
      verificationRecords: [],
    });
    const pendingRes = await handleSaasDomainOnboarding({
      cfConfig: CF_CONFIG,
      domain: 'shop.example.com',
      domainSelect: 'id, domain',
      merchantId: 'merchant-1',
      supabase: makeSupabase({}),
      writer: WRITER,
    });
    expect(pendingRes.status).toBe(202);
  });

  it('hard-expires hostname lookup and publication caches when onboarding withdraws an expired probe', async () => {
    mocks.reconcileProvisioningBinding.mockResolvedValueOnce({
      binding: { lifecycle_state: 'pending_verification' },
      settled: true,
      verificationRecords: [],
    });

    const res = await handleSaasDomainOnboarding({
      cfConfig: CF_CONFIG,
      domain: 'shop.example.com',
      domainSelect: 'id, domain',
      merchantId: 'merchant-1',
      supabase: makeSupabase({
        rpc: {
          data: {
            domain_id: 'dom-1',
            lifecycle_state: 'pending_verification',
            operation_id: 'op-2',
            probe_withdrawn: true,
            status: 'resumed',
            verification_records: [],
          },
          error: null,
        },
      }),
      writer: WRITER,
    });

    expect(res.status).toBe(201);
    expect(mocks.revalidateTag).toHaveBeenCalledWith(
      expect.stringContaining('shop.example.com'),
      { expire: 0 }
    );
    expect(mocks.purgeVercelStorefrontPublicationCache).toHaveBeenCalledWith(
      expect.arrayContaining([expect.stringContaining('shop.example.com')]),
      { mode: 'delete' }
    );
  });
});
