import { beforeEach, describe, expect, it, vi } from 'vitest';

const cfMocks = vi.hoisted(() => ({
  deleteCloudflareCustomHostnameVerified: vi.fn(),
  findCloudflareCustomHostnameByName: vi.fn(),
  revalidateTag: vi.fn(),
  purgeVercelStorefrontPublicationCache: vi.fn(),
}));

vi.mock('next/cache', () => ({
  revalidateTag: (...args: unknown[]) => cfMocks.revalidateTag(...args),
}));
vi.mock('@/lib/cloudflare-saas', () => ({
  deleteCloudflareCustomHostnameVerified:
    cfMocks.deleteCloudflareCustomHostnameVerified,
  findCloudflareCustomHostnameByName:
    cfMocks.findCloudflareCustomHostnameByName,
}));
vi.mock('@/lib/vercel-storefront-publication-cache', () => ({
  purgeVercelStorefrontPublicationCache: (...args: unknown[]) =>
    cfMocks.purgeVercelStorefrontPublicationCache(...args),
}));
vi.mock('@/lib/vercel', () => ({
  vercel: {
    addDomain: vi.fn(),
    removeDomain: vi.fn(),
    verifyDomain: vi.fn(),
  },
}));

import type {
  DomainBindingRow,
  DomainLifecycleWriter,
} from '@/lib/domain-lifecycle-writer';
import { reconcileDeletingBinding } from './domain-saas-deletion';

function makeBinding(
  overrides: Partial<DomainBindingRow> = {}
): DomainBindingRow {
  return {
    id: 'binding-1',
    domain_id: 'dom-1',
    merchant_id: 'merch-1',
    hostname: 'shop.example.com',
    dns_routing_provider: 'cloudflare_saas',
    requested_is_primary: false,
    lifecycle_state: 'deleting',
    current_operation_id: 'op-1',
    in_flight_lease_until: null,
    cloudflare_zone_id: 'zone-1',
    cloudflare_hostname_id: 'cf-host-1',
    cloudflare_create_state: 'confirmed',
    vercel_create_state: 'confirmed',
    provider_verification_records: [],
    next_reconcile_at: null,
    ...overrides,
  };
}

describe('reconcileDeletingBinding', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    cfMocks.purgeVercelStorefrontPublicationCache.mockResolvedValue({
      ok: true,
      reason: 'deleted',
    });
  });

  it('returns released=false without calling providers when current_operation_id is null', async () => {
    const binding = makeBinding({ current_operation_id: null });
    const writer = {
      recordProviderResult: vi.fn(),
      finalizeDomainDeletion: vi.fn(),
    } as unknown as DomainLifecycleWriter;

    const result = await reconcileDeletingBinding(binding, {
      cfConfig: { apiToken: 'tok', zoneId: 'zone-1' },
      writer,
    });

    expect(result).toEqual({ released: false, binding });
    expect(writer.recordProviderResult).not.toHaveBeenCalled();
  });

  it('deletes confirmed Cloudflare and Vercel bindings and finalizes deletion', async () => {
    const initial = makeBinding();
    const afterCf = makeBinding({ cloudflare_create_state: 'deleted' });
    const afterVercel = makeBinding({
      cloudflare_create_state: 'deleted',
      vercel_create_state: 'deleted',
    });

    cfMocks.deleteCloudflareCustomHostnameVerified.mockResolvedValueOnce(
      undefined
    );
    const removeDomain = vi.fn().mockResolvedValueOnce(undefined);
    const writer = {
      recordProviderResult: vi
        .fn()
        .mockResolvedValueOnce(afterCf)
        .mockResolvedValueOnce(afterVercel),
      finalizeDomainDeletion: vi.fn().mockResolvedValueOnce(true),
    } as unknown as DomainLifecycleWriter;

    const result = await reconcileDeletingBinding(initial, {
      cfConfig: { apiToken: 'tok', zoneId: 'zone-1' },
      writer,
      vercelClient: {
        addDomain: vi.fn(),
        removeDomain,
        verifyDomain: vi.fn(),
      },
    });

    expect(result.released).toBe(true);
    expect(
      cfMocks.deleteCloudflareCustomHostnameVerified
    ).toHaveBeenCalledOnce();
    expect(removeDomain).toHaveBeenCalledWith(
      'shop.example.com',
      expect.any(Object)
    );
    expect(writer.finalizeDomainDeletion).toHaveBeenCalledWith(
      'dom-1',
      'op-1',
      false
    );
  });

  it('keeps an unresolved Cloudflare create indeterminate when lookup finds nothing', async () => {
    const initial = makeBinding({
      cloudflare_hostname_id: null,
      cloudflare_create_state: 'in_flight',
      vercel_create_state: 'none',
    });
    const indeterminate = makeBinding({
      cloudflare_hostname_id: null,
      cloudflare_create_state: 'indeterminate',
      vercel_create_state: 'none',
    });
    cfMocks.findCloudflareCustomHostnameByName.mockResolvedValueOnce(null);
    const writer = {
      recordProviderResult: vi.fn().mockResolvedValueOnce(indeterminate),
      finalizeDomainDeletion: vi.fn().mockResolvedValueOnce(false),
    } as unknown as DomainLifecycleWriter;

    const result = await reconcileDeletingBinding(initial, {
      cfConfig: { apiToken: 'tok', zoneId: 'zone-1' },
      writer,
      vercelClient: {
        addDomain: vi.fn(),
        removeDomain: vi.fn(),
        verifyDomain: vi.fn(),
      },
    });

    expect(result.released).toBe(false);
    expect(writer.recordProviderResult).toHaveBeenCalledWith(
      expect.objectContaining({
        provider: 'cloudflare',
        state: 'indeterminate',
      })
    );
  });

  it('defers finalizeDomainDeletion when storefront publication cache purge fails so cron retries', async () => {
    const terminalBinding = makeBinding({
      cloudflare_create_state: 'deleted',
      vercel_create_state: 'deleted',
    });
    cfMocks.purgeVercelStorefrontPublicationCache.mockResolvedValueOnce({
      ok: false,
      reason: 'request_failed',
    });
    const writer = {
      recordProviderResult: vi.fn(),
      finalizeDomainDeletion: vi.fn(),
    } as unknown as DomainLifecycleWriter;

    const result = await reconcileDeletingBinding(terminalBinding, {
      cfConfig: { apiToken: 'tok', zoneId: 'zone-1' },
      writer,
    });

    expect(result.released).toBe(false);
    expect(cfMocks.revalidateTag).toHaveBeenCalledWith(
      expect.stringContaining('shop.example.com'),
      { expire: 0 }
    );
    expect(cfMocks.purgeVercelStorefrontPublicationCache).toHaveBeenCalledWith(
      expect.arrayContaining([expect.stringContaining('shop.example.com')]),
      { mode: 'delete' }
    );
    expect(writer.finalizeDomainDeletion).not.toHaveBeenCalled();
  });
});
