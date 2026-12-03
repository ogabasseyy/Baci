import { beforeEach, describe, expect, it, vi } from 'vitest';

const cfMocks = vi.hoisted(() => ({
  createCloudflareCustomHostname: vi.fn(),
  extractCloudflareVerificationRecords: vi.fn(),
  findCloudflareCustomHostnameByName: vi.fn(),
  getCloudflareCustomHostname: vi.fn(),
  CloudflareSaasError: class CloudflareSaasError extends Error {
    httpStatus?: number;
    constructor(message: string, httpStatus?: number) {
      super(message);
      this.httpStatus = httpStatus;
    }
  },
}));

vi.mock('@/lib/cloudflare-saas', () => cfMocks);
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
import { reconcileProvisioningBinding } from './domain-saas-provisioning';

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
    lifecycle_state: 'provisioning',
    current_operation_id: 'op-1',
    in_flight_lease_until: null,
    cloudflare_zone_id: 'zone-1',
    cloudflare_hostname_id: null,
    cloudflare_create_state: 'none',
    vercel_create_state: 'none',
    provider_verification_records: [],
    next_reconcile_at: null,
    ...overrides,
  };
}

describe('reconcileProvisioningBinding', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('returns settled=false without calling providers when current_operation_id is null', async () => {
    const binding = makeBinding({ current_operation_id: null });
    const writer = {
      recordProviderResult: vi.fn(),
    } as unknown as DomainLifecycleWriter;

    const result = await reconcileProvisioningBinding(binding, {
      cfConfig: { apiToken: 'tok', zoneId: 'zone-1' },
      writer,
    });

    expect(result.settled).toBe(false);
    expect(writer.recordProviderResult).not.toHaveBeenCalled();
  });

  it('provisions Cloudflare and Vercel and settles into pending_verification', async () => {
    const initial = makeBinding();
    const cfInFlight = makeBinding({ cloudflare_create_state: 'in_flight' });
    const cfConfirmed = makeBinding({
      cloudflare_create_state: 'confirmed',
      cloudflare_hostname_id: 'cf-1',
    });
    const vercelInFlight = makeBinding({
      cloudflare_create_state: 'confirmed',
      cloudflare_hostname_id: 'cf-1',
      vercel_create_state: 'in_flight',
    });
    const settledBinding = makeBinding({
      lifecycle_state: 'pending_verification',
      cloudflare_create_state: 'confirmed',
      cloudflare_hostname_id: 'cf-1',
      vercel_create_state: 'confirmed',
    });

    cfMocks.findCloudflareCustomHostnameByName.mockResolvedValueOnce(null);
    cfMocks.createCloudflareCustomHostname.mockResolvedValueOnce({
      id: 'cf-1',
      hostname: 'shop.example.com',
    });
    cfMocks.extractCloudflareVerificationRecords.mockReturnValueOnce([
      {
        name: '_cf-custom-hostname.shop.example.com',
        purpose: 'ownership',
        status: 'pending',
        type: 'TXT',
        value: 'token-1',
      },
    ]);

    const addDomain = vi.fn().mockResolvedValueOnce({ verification: [] });
    const writer = {
      recordProviderResult: vi
        .fn()
        .mockResolvedValueOnce(cfInFlight)
        .mockResolvedValueOnce(cfConfirmed)
        .mockResolvedValueOnce(vercelInFlight)
        .mockResolvedValueOnce(settledBinding),
    } as unknown as DomainLifecycleWriter;

    const result = await reconcileProvisioningBinding(initial, {
      cfConfig: { apiToken: 'tok', zoneId: 'zone-1' },
      writer,
      vercelClient: {
        addDomain,
        removeDomain: vi.fn(),
        verifyDomain: vi.fn(),
      },
    });

    expect(result.settled).toBe(true);
    expect(cfMocks.createCloudflareCustomHostname).toHaveBeenCalledOnce();
    expect(addDomain).toHaveBeenCalledOnce();
  });

  it('never issues a second Cloudflare create when resuming an unresolved attempt', async () => {
    const initial = makeBinding({
      cloudflare_create_state: 'in_flight',
      vercel_create_state: 'confirmed',
    });
    const indeterminate = makeBinding({
      cloudflare_create_state: 'indeterminate',
      vercel_create_state: 'confirmed',
    });
    cfMocks.findCloudflareCustomHostnameByName.mockResolvedValueOnce(null);
    const writer = {
      recordProviderResult: vi.fn().mockResolvedValueOnce(indeterminate),
    } as unknown as DomainLifecycleWriter;

    const result = await reconcileProvisioningBinding(initial, {
      cfConfig: { apiToken: 'tok', zoneId: 'zone-1' },
      writer,
      vercelClient: {
        addDomain: vi.fn(),
        removeDomain: vi.fn(),
        verifyDomain: vi.fn(),
      },
    });

    expect(result.settled).toBe(false);
    expect(cfMocks.createCloudflareCustomHostname).not.toHaveBeenCalled();
    expect(writer.recordProviderResult).toHaveBeenCalledWith(
      expect.objectContaining({
        provider: 'cloudflare',
        state: 'indeterminate',
      })
    );
  });

  it('keeps an unresolved Cloudflare create indeterminate when recovery GET returns HTTP 429', async () => {
    const initial = makeBinding({
      cloudflare_create_state: 'indeterminate',
      vercel_create_state: 'confirmed',
    });
    cfMocks.findCloudflareCustomHostnameByName.mockRejectedValueOnce(
      new cfMocks.CloudflareSaasError('rate limited', 429)
    );
    const writer = {
      recordProviderResult: vi.fn().mockResolvedValueOnce(initial),
    } as unknown as DomainLifecycleWriter;

    const result = await reconcileProvisioningBinding(initial, {
      cfConfig: { apiToken: 'tok', zoneId: 'zone-1' },
      writer,
      vercelClient: {
        addDomain: vi.fn(),
        removeDomain: vi.fn(),
        verifyDomain: vi.fn(),
      },
    });

    expect(result.settled).toBe(false);
    expect(cfMocks.createCloudflareCustomHostname).not.toHaveBeenCalled();
    expect(writer.recordProviderResult).toHaveBeenCalledWith(
      expect.objectContaining({
        provider: 'cloudflare',
        state: 'indeterminate',
        nextReconcileSeconds: 120,
      })
    );
  });
});
