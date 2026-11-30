import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mockCreateDomainLifecycleWriter = vi.fn();

vi.mock('@/lib/domain-lifecycle-writer', () => ({
  createDomainLifecycleWriter: () => mockCreateDomainLifecycleWriter(),
}));

import { resolveMerchantSaasPurgeTargets } from './merchant-saas-purge-targets';

describe('resolveMerchantSaasPurgeTargets', () => {
  const originalZoneEnv = process.env.CLOUDFLARE_SAAS_ZONE_ID;

  beforeEach(() => {
    vi.clearAllMocks();
    delete process.env.CLOUDFLARE_SAAS_ZONE_ID;
  });

  afterEach(() => {
    if (originalZoneEnv === undefined) {
      delete process.env.CLOUDFLARE_SAAS_ZONE_ID;
    } else {
      process.env.CLOUDFLARE_SAAS_ZONE_ID = originalZoneEnv;
    }
  });

  it('groups persisted active hostnames by zone ID even when CLOUDFLARE_SAAS_ZONE_ID is unset during rotation', async () => {
    mockCreateDomainLifecycleWriter.mockReturnValue({
      listActiveSaasPurgeTargets: vi.fn().mockResolvedValue([
        { hostname: 'ShopA.Example.com', cloudflare_zone_id: 'zone_old' },
        { hostname: 'shopa.example.com', cloudflare_zone_id: 'zone_old' },
        { hostname: 'shopb.example.com', cloudflare_zone_id: 'zone_new' },
      ]),
    });

    const result = await resolveMerchantSaasPurgeTargets('merchant-1');

    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.zones.get('zone_old')).toEqual(['shopa.example.com']);
      expect(result.zones.get('zone_new')).toEqual(['shopb.example.com']);
    }
  });

  it('uses CLOUDFLARE_SAAS_ZONE_ID fallback when persisted zone is null and fails closed when both are missing', async () => {
    process.env.CLOUDFLARE_SAAS_ZONE_ID = 'zone_default';
    mockCreateDomainLifecycleWriter.mockReturnValue({
      listActiveSaasPurgeTargets: vi
        .fn()
        .mockResolvedValue([
          { hostname: 'shop.example.com', cloudflare_zone_id: null },
        ]),
    });

    const withFallback = await resolveMerchantSaasPurgeTargets('merchant-1');
    expect(withFallback.ok).toBe(true);
    if (withFallback.ok) {
      expect(withFallback.zones.get('zone_default')).toEqual([
        'shop.example.com',
      ]);
    }

    delete process.env.CLOUDFLARE_SAAS_ZONE_ID;
    const withoutZone = await resolveMerchantSaasPurgeTargets('merchant-1');
    expect(withoutZone).toEqual({
      ok: false,
      errorCode: 'saas_purge_zone_missing',
    });
  });

  it('returns empty map when neither writer nor zone is configured, and fails closed when zone is set without writer', async () => {
    mockCreateDomainLifecycleWriter.mockReturnValue(null);

    const unconfigured = await resolveMerchantSaasPurgeTargets('merchant-1');
    expect(unconfigured.ok).toBe(true);
    if (unconfigured.ok) {
      expect(unconfigured.zones.size).toBe(0);
    }

    process.env.CLOUDFLARE_SAAS_ZONE_ID = 'zone_1';
    const missingWriter = await resolveMerchantSaasPurgeTargets('merchant-1');
    expect(missingWriter).toEqual({
      ok: false,
      errorCode: 'saas_purge_writer_unavailable',
    });
  });

  it('fails closed when the restricted writer lookup throws', async () => {
    mockCreateDomainLifecycleWriter.mockReturnValue({
      listActiveSaasPurgeTargets: vi
        .fn()
        .mockRejectedValue(new Error('db timeout')),
    });

    const failed = await resolveMerchantSaasPurgeTargets('merchant-1');
    expect(failed).toEqual({
      ok: false,
      errorCode: 'saas_purge_target_lookup_failed',
    });
  });
});
