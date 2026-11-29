import type { SupabaseClient } from '@supabase/supabase-js';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  after: vi.fn(),
  createDomainLifecycleWriter: vi.fn(),
  purgeVercelStorefrontPublicationCache: vi.fn(),
  readCloudflareSaasConfig: vi.fn(),
  reconcileDeletingBinding: vi.fn(),
  revalidateMerchantFeed: vi.fn(),
  revalidateTag: vi.fn(),
  triggerDomainEdgeConfigSync: vi.fn(),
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

vi.mock('@/lib/cloudflare-saas', () => ({
  readCloudflareSaasConfig: () => mocks.readCloudflareSaasConfig(),
}));

vi.mock('@/lib/domain-lifecycle-writer', () => ({
  createDomainLifecycleWriter: () => mocks.createDomainLifecycleWriter(),
}));

vi.mock('@/lib/domain-saas-orchestrator', () => ({
  reconcileDeletingBinding: (...args: unknown[]) =>
    mocks.reconcileDeletingBinding(...args),
}));

vi.mock('@/lib/edge-config-sync', () => ({
  triggerDomainEdgeConfigSync: () => mocks.triggerDomainEdgeConfigSync(),
}));

vi.mock('@/lib/vercel-storefront-publication-cache', () => ({
  purgeVercelStorefrontPublicationCache: (...args: unknown[]) =>
    mocks.purgeVercelStorefrontPublicationCache(...args),
}));

import { handleSaasDomainDeletion } from './saas-deletion-handler';

const BINDING_ROW = {
  cloudflare_create_state: 'confirmed',
  cloudflare_hostname_id: 'cf_1',
  cloudflare_zone_id: 'zone_1',
  current_operation_id: 'op-old',
  dns_routing_provider: 'cloudflare_saas',
  domain_id: 'dom-1',
  hostname: 'shop.example.com',
  id: 'binding-1',
  in_flight_lease_until: null,
  lifecycle_state: 'active',
  merchant_id: 'merchant-1',
  next_reconcile_at: null,
  provider_verification_records: [],
  requested_is_primary: false,
  vercel_create_state: 'confirmed',
};

function makeSupabase(options: {
  binding?: { data: unknown; error: unknown };
  rpc?: { data: unknown; error: unknown };
}): SupabaseClient {
  return {
    from: vi.fn(() => ({
      select: vi.fn(() => ({
        eq: vi.fn(() => ({
          maybeSingle: vi
            .fn()
            .mockResolvedValue(
              options.binding ?? { data: BINDING_ROW, error: null }
            ),
        })),
      })),
    })),
    rpc: vi.fn().mockResolvedValue(
      options.rpc ?? {
        data: { status: 'deleting', operation_id: 'op-del-1' },
        error: null,
      }
    ),
  } as unknown as SupabaseClient;
}

describe('handleSaasDomainDeletion', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.readCloudflareSaasConfig.mockReturnValue({
      apiToken: 'cf-tok',
      zoneId: 'zone_1',
    });
    mocks.createDomainLifecycleWriter.mockReturnValue({});
    mocks.purgeVercelStorefrontPublicationCache.mockResolvedValue(undefined);
    mocks.triggerDomainEdgeConfigSync.mockResolvedValue(true);
  });

  it('returns null when no SaaS binding exists and 503 when lifecycle writer is unavailable', async () => {
    const legacy = await handleSaasDomainDeletion({
      domainId: 'dom-1',
      merchantId: 'merchant-1',
      normalizedDomain: 'shop.example.com',
      supabase: makeSupabase({ binding: { data: null, error: null } }),
    });
    expect(legacy).toBeNull();

    mocks.createDomainLifecycleWriter.mockReturnValueOnce(null);
    const unavailable = await handleSaasDomainDeletion({
      domainId: 'dom-1',
      merchantId: 'merchant-1',
      normalizedDomain: 'shop.example.com',
      supabase: makeSupabase({}),
    });
    expect(unavailable?.status).toBe(503);
  });

  it('maps in_flight_lease_active to 409 and in_flight RPC status to HTTP 202', async () => {
    const conflict = await handleSaasDomainDeletion({
      domainId: 'dom-1',
      merchantId: 'merchant-1',
      normalizedDomain: 'shop.example.com',
      supabase: makeSupabase({
        rpc: { data: null, error: { message: 'in_flight_lease_active' } },
      }),
    });
    expect(conflict?.status).toBe(409);

    const inFlight = await handleSaasDomainDeletion({
      domainId: 'dom-1',
      merchantId: 'merchant-1',
      normalizedDomain: 'shop.example.com',
      supabase: makeSupabase({
        rpc: { data: { status: 'in_flight' }, error: null },
      }),
    });
    expect(inFlight?.status).toBe(202);
    expect(mocks.reconcileDeletingBinding).not.toHaveBeenCalled();
  });

  it('releases immediately with cache hard-expiry on 200 and returns 202 when cleanup remains pending', async () => {
    mocks.reconcileDeletingBinding.mockResolvedValueOnce({
      binding: BINDING_ROW,
      released: true,
    });
    const releasedRes = await handleSaasDomainDeletion({
      domainId: 'dom-1',
      merchantId: 'merchant-1',
      normalizedDomain: 'shop.example.com',
      supabase: makeSupabase({}),
    });
    expect(releasedRes?.status).toBe(200);
    expect(mocks.revalidateTag).toHaveBeenCalledWith(
      expect.stringContaining('shop.example.com'),
      { expire: 0 }
    );
    expect(mocks.purgeVercelStorefrontPublicationCache).toHaveBeenCalledWith(
      expect.arrayContaining([expect.stringContaining('shop.example.com')]),
      { mode: 'delete' }
    );
    expect(mocks.revalidateMerchantFeed).toHaveBeenCalledWith('merchant-1');
    expect(mocks.after).toHaveBeenCalledTimes(1);

    mocks.revalidateTag.mockClear();
    mocks.reconcileDeletingBinding.mockResolvedValueOnce({
      binding: BINDING_ROW,
      released: false,
    });
    const pendingRes = await handleSaasDomainDeletion({
      domainId: 'dom-1',
      merchantId: 'merchant-1',
      normalizedDomain: 'shop.example.com',
      supabase: makeSupabase({}),
    });
    expect(pendingRes?.status).toBe(202);
    expect(mocks.revalidateTag).not.toHaveBeenCalled();
  });
});
