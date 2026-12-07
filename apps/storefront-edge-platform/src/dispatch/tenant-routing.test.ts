import { describe, expect, it } from 'vitest';
import {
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

    expect(parseIncomingStorefrontHost('ogabassey.com', DOMAINS)).toEqual({
      hostKind: 'custom-domain',
      hostname: 'ogabassey.com',
    });

    expect(parseIncomingStorefrontHost('mybaci.store', DOMAINS)).toBeNull();
    expect(parseIncomingStorefrontHost('a.b.mybaci.store', DOMAINS)).toBeNull();
  });

  it('validates tenant descriptors fail-closed against malformed UUIDs, digests, or script names', async () => {
    const valid = validateTenantEdgeDescriptor({
      merchantId: '11111111-1111-4111-8111-111111111111',
      merchantSlug: 'orbit-gadgets',
      scriptName: 'storefront_orbit_1',
      buildDigest: 'a'.repeat(64),
      claimedRoutes: ['/', '/products/:slug'],
      edgeSwitchedAt: '2026-12-06T00:00:00Z',
    });
    expect(valid?.merchantSlug).toBe('orbit-gadgets');
    expect(typeof valid?.edgeSwitchedAtMs).toBe('number');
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

    // Defaults customDomain from manifest key for custom-domain entries in TENANT_MANIFEST_JSON
    const manifestCustom = await resolveTenantDescriptor(
      {
        RELEASE_ASSETS: {
          async get() {
            return null;
          },
        },
        TENANT_MANIFEST_JSON: JSON.stringify({
          'shop.orbit.example': {
            merchantId: '11111111-1111-4111-8111-111111111111',
            merchantSlug: 'orbit-gadgets',
            scriptName: 'storefront_orbit_1',
            buildDigest: 'a'.repeat(64),
            claimedRoutes: ['/'],
          },
        }),
      },
      { hostKind: 'custom-domain', hostname: 'shop.orbit.example' }
    );
    expect(manifestCustom?.customDomain).toBe('shop.orbit.example');

    // Preview TTL rejects expired preview descriptors and malformed previewExpiresAt timestamps
    expect(
      validateTenantEdgeDescriptor({
        merchantId: '11111111-1111-4111-8111-111111111111',
        merchantSlug: 'orbit-gadgets',
        scriptName: 'storefront_orbit_1',
        buildDigest: 'a'.repeat(64),
        previewExpiresAt: 'not-a-timestamp',
      })
    ).toBeNull();
    const expiredPreview = validateTenantEdgeDescriptor({
      merchantId: '11111111-1111-4111-8111-111111111111',
      merchantSlug: 'orbit-gadgets',
      scriptName: 'storefront_orbit_1',
      buildDigest: 'a'.repeat(64),
      previewExpiresAt: new Date(Date.now() - 60_000).toISOString(),
    });
    expect(
      await verifyDescriptorMatchesHost(expiredPreview, {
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
          merchantId: '11111111-1111-4111-8111-111111111111',
          merchantSlug: 'orbit-gadgets',
          scriptName: 'sf_v2',
          buildDigest: 'b'.repeat(64),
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
      merchantId: '11111111-1111-4111-8111-111111111111',
      merchantSlug: 'orbit-gadgets',
      scriptName: 'sf_v1',
      buildDigest: 'a'.repeat(64),
      claimedRoutes: ['/'],
      customDomain: 'd1.orbit.example',
      activeDomains: ['d1.orbit.example', 'd2.orbit.example'],
    });
    const resolvedBeforeFlip = await resolveTenantDescriptor(
      { RELEASE_ASSETS: r2Bucket },
      { hostKind: 'custom-domain', hostname: 'd1.orbit.example' }
    );
    expect(resolvedBeforeFlip?.scriptName).toBe('sf_v1');
    expect(resolvedBeforeFlip?.buildDigest).toBe('a'.repeat(64));
  });
});
