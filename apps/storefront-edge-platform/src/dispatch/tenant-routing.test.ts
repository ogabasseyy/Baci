import { describe, expect, it } from 'vitest';
import {
  deriveExpectedTenantWorkerScriptName,
  parseIncomingStorefrontHost,
  resolveTenantDescriptor,
  validateTenantEdgeDescriptor,
  verifyDescriptorMatchesHost,
} from './tenant-routing';

const DOMAINS = {
  isolatedStoreDomain: 'mybaci.store',
  previewDomain: 'baci-preview.com',
};

describe('tenant-routing', () => {
  it('parses isolated, preview, and custom-domain hosts while rejecting apex and multi-level subdomains', () => {
    expect(
      parseIncomingStorefrontHost('orbit-gadgets.mybaci.store:443', DOMAINS)
    ).toEqual({ hostKind: 'isolated', slug: 'orbit-gadgets' });

    expect(
      parseIncomingStorefrontHost(
        'foo--bar--a1b2c3d4e5f6.baci-preview.com',
        DOMAINS
      )
    ).toEqual({
      hostKind: 'preview',
      slug: 'foo--bar',
      previewBuildPrefix: 'a1b2c3d4e5f6',
      previewHostLabel: 'foo--bar--a1b2c3d4e5f6',
    });

    expect(
      parseIncomingStorefrontHost(`${'a'.repeat(64)}.baci-preview.com`, DOMAINS)
    ).toBeNull();
    // Slug-only non-versioned preview hostnames are rejected at parse time
    expect(
      parseIncomingStorefrontHost('orbit-gadgets.baci-preview.com', DOMAINS)
    ).toBeNull();

    expect(parseIncomingStorefrontHost('ogabassey.com', DOMAINS)).toEqual({
      hostKind: 'custom-domain',
      hostname: 'ogabassey.com',
    });

    expect(parseIncomingStorefrontHost('mybaci.store', DOMAINS)).toBeNull();
    expect(parseIncomingStorefrontHost('a.b.mybaci.store', DOMAINS)).toBeNull();
  });

  it('validates tenant descriptors fail-closed against malformed UUIDs, digests, cross-tenant script names, or missing preview requirePublishedState', async () => {
    const merchantId = '11111111-1111-4111-8111-111111111111';
    const digestA = 'a'.repeat(64);
    const digestB = 'b'.repeat(64);
    const sfV1 = await deriveExpectedTenantWorkerScriptName(
      merchantId,
      digestA
    );
    const sfV2 = await deriveExpectedTenantWorkerScriptName(
      merchantId,
      digestB
    );
    const valid = validateTenantEdgeDescriptor({
      merchantId,
      merchantSlug: 'orbit-gadgets',
      scriptName: sfV1,
      buildDigest: digestA,
      claimedRoutes: ['/', '/products/:slug'],
      edgeSwitchedAt: '2026-12-06T00:00:00Z',
    });
    expect(valid?.merchantSlug).toBe('orbit-gadgets');
    expect(typeof valid?.edgeSwitchedAtMs).toBe('number');
    // Cross-tenant or un-derived scriptName fails closed
    expect(
      await verifyDescriptorMatchesHost(
        { ...(valid as NonNullable<typeof valid>), scriptName: 'sf_foreign_1' },
        { hostKind: 'isolated', slug: 'orbit-gadgets' }
      )
    ).toBeNull();
    // Custom-domain lookup requires explicit customDomain match (rejects null)
    expect(
      await verifyDescriptorMatchesHost(valid, {
        hostKind: 'custom-domain',
        hostname: 'orbit.example',
      })
    ).toBeNull();
    expect(
      (
        await verifyDescriptorMatchesHost(
          {
            ...(valid as NonNullable<typeof valid>),
            customDomain: 'orbit.example',
          },
          { hostKind: 'custom-domain', hostname: 'orbit.example' }
        )
      )?.customDomain
    ).toBe('orbit.example');

    expect(
      validateTenantEdgeDescriptor({
        merchantId: 'not-a-uuid',
        merchantSlug: 'orbit-gadgets',
        scriptName: 'storefront_orbit_1',
        buildDigest: 'a'.repeat(64),
      })
    ).toBeNull();

    expect(
      validateTenantEdgeDescriptor({
        merchantId: '11111111-1111-4111-8111-111111111111',
        merchantSlug: 'orbit-gadgets',
        scriptName: '../escape',
        buildDigest: 'a'.repeat(64),
      })
    ).toBeNull();
    // Propagates R2 descriptor store failure so dispatch worker converts it into a governed 502
    await expect(
      resolveTenantDescriptor(
        {
          RELEASE_ASSETS: {
            async get() {
              throw new Error('R2 outage');
            },
          },
        },
        { hostKind: 'isolated', slug: 'orbit-gadgets' }
      )
    ).rejects.toThrow('R2 outage');

    // Preview TTL rejects expired preview descriptors and malformed previewExpiresAt / edgeSwitchedAt / customDomain values
    for (const badPatch of [
      { previewExpiresAt: 'not-a-timestamp' },
      { edgeSwitchedAt: 'not-a-timestamp' },
      { customDomain: 'orbit.example@evil.example' },
      { customDomain: 'orbit.example:8443' },
      { customDomain: 'orbit.example/path' },
      { activeDomains: ['orbit.example', 'https://evil.example'] },
    ]) {
      expect(
        validateTenantEdgeDescriptor({
          merchantId,
          merchantSlug: 'orbit-gadgets',
          scriptName: sfV1,
          buildDigest: digestA,
          ...badPatch,
        })
      ).toBeNull();
    }
    const expiredPreview = validateTenantEdgeDescriptor({
      merchantId,
      merchantSlug: 'orbit-gadgets',
      scriptName: sfV1,
      buildDigest: digestA,
      previewExpiresAt: new Date(Date.now() - 60_000).toISOString(),
      requirePublishedState: false,
    });
    expect(
      await verifyDescriptorMatchesHost(expiredPreview, {
        hostKind: 'preview',
        slug: 'orbit-gadgets',
        previewBuildPrefix: 'a'.repeat(12),
        previewHostLabel: `orbit-gadgets--${'a'.repeat(12)}`,
      })
    ).toBeNull();

    // Preview descriptor missing explicit boolean requirePublishedState or missing previewExpiresAt fails closed
    expect(
      validateTenantEdgeDescriptor({
        merchantId,
        merchantSlug: 'orbit-gadgets',
        scriptName: sfV1,
        buildDigest: digestA,
        requirePublishedState: false,
      })
    ).toBeNull();
    expect(
      await verifyDescriptorMatchesHost(
        {
          ...(valid as NonNullable<typeof valid>),
          requirePublishedState: false,
        },
        {
          hostKind: 'preview',
          slug: 'orbit-gadgets',
          previewBuildPrefix: 'a'.repeat(12),
          previewHostLabel: `orbit-gadgets--${'a'.repeat(12)}`,
        }
      )
    ).toBeNull();
    const previewWithoutPosture = validateTenantEdgeDescriptor({
      merchantId,
      merchantSlug: 'orbit-gadgets',
      scriptName: sfV1,
      buildDigest: digestA,
      previewExpiresAt: new Date(Date.now() + 60_000).toISOString(),
    });
    expect(
      await verifyDescriptorMatchesHost(previewWithoutPosture, {
        hostKind: 'preview',
        slug: 'orbit-gadgets',
        previewBuildPrefix: 'a'.repeat(12),
        previewHostLabel: `orbit-gadgets--${'a'.repeat(12)}`,
      })
    ).toBeNull();

    // Single-pointer multi-domain atomicity: staged custom-domain descriptors stay on old slugKey buildDigest (or 404 if initial slugKey is not yet written) until slugKey flips
    const r2Map = new Map<string, unknown>([
      [
        'routing/domains/d1.orbit.example.json',
        {
          merchantId,
          merchantSlug: 'orbit-gadgets',
          scriptName: sfV2,
          buildDigest: digestB,
          claimedRoutes: ['/'],
          customDomain: 'd1.orbit.example',
          requiresSlugPointer: true,
        },
      ],
    ]);
    const r2Bucket = {
      async get(key: string) {
        const val = r2Map.get(key);
        return val
          ? {
              size: 256,
              async json() {
                return val;
              },
            }
          : null;
      },
    };
    // Initial crash before slugKey exists -> returns null (404, zero partial activation)
    expect(
      await resolveTenantDescriptor(
        { RELEASE_ASSETS: r2Bucket },
        { hostKind: 'custom-domain', hostname: 'd1.orbit.example' }
      )
    ).toBeNull();

    // Crash during v1 -> v2 update before slugKey flips -> d1 still serves v1 from slugKey atomically
    r2Map.set('routing/slugs/orbit-gadgets.json', {
      merchantId,
      merchantSlug: 'orbit-gadgets',
      scriptName: sfV1,
      buildDigest: digestA,
      claimedRoutes: ['/'],
      customDomain: 'd1.orbit.example',
      activeDomains: ['d1.orbit.example', 'd2.orbit.example'],
    });
    const resolvedBeforeFlip = await resolveTenantDescriptor(
      { RELEASE_ASSETS: r2Bucket },
      { hostKind: 'custom-domain', hostname: 'd1.orbit.example' }
    );
    expect(resolvedBeforeFlip?.scriptName).toBe(sfV1);
    expect(resolvedBeforeFlip?.buildDigest).toBe(digestA);
  });
});
