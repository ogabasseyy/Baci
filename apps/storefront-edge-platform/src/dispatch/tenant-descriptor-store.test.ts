import { describe, expect, it } from 'vitest';
import {
  type DescriptorBucketLike,
  resolveTenantDescriptor,
} from './tenant-descriptor-store';

const MERCHANT_A = '11111111-1111-4111-8111-111111111111';
const MERCHANT_B = '99999999-9999-4999-8999-999999999999';
const DIGEST = 'a'.repeat(64);

function makeBucket(
  entries: Record<string, { value: unknown; size?: number }>
): DescriptorBucketLike {
  return {
    async get(key: string) {
      const hit = entries[key];
      if (!hit) return null;
      return {
        size: hit.size ?? 256,
        async json() {
          return hit.value;
        },
      };
    },
  };
}

describe('tenant-descriptor-store', () => {
  it('enforces custom-domain slug-pointer authorization, rejects merchantId mismatches, and drops >64 KiB descriptors', async () => {
    const mismatchBucket = makeBucket({
      'routing/domains/shop.orbit.example.json': {
        value: {
          merchantId: MERCHANT_A,
          merchantSlug: 'orbit',
          scriptName: 'sf_a',
          buildDigest: DIGEST,
          claimedRoutes: ['/'],
          customDomain: 'shop.orbit.example',
        },
      },
      'routing/slugs/orbit.json': {
        value: {
          merchantId: MERCHANT_B,
          merchantSlug: 'orbit',
          scriptName: 'sf_b',
          buildDigest: DIGEST,
          claimedRoutes: ['/'],
          customDomain: 'shop.orbit.example',
        },
      },
    });
    expect(
      await resolveTenantDescriptor(
        { RELEASE_ASSETS: mismatchBucket },
        { hostKind: 'custom-domain', hostname: 'shop.orbit.example' }
      )
    ).toBeNull();

    // Rejects custom domain no longer authorized in slugDesc.customDomain / slugDesc.activeDomains
    const unauthorizedDomainBucket = makeBucket({
      'routing/domains/old.orbit.example.json': {
        value: {
          merchantId: MERCHANT_A,
          merchantSlug: 'orbit',
          scriptName: 'sf_a',
          buildDigest: DIGEST,
          claimedRoutes: ['/'],
          customDomain: 'old.orbit.example',
        },
      },
      'routing/slugs/orbit.json': {
        value: {
          merchantId: MERCHANT_A,
          merchantSlug: 'orbit',
          scriptName: 'sf_a',
          buildDigest: DIGEST,
          claimedRoutes: ['/'],
          customDomain: 'new.orbit.example',
          activeDomains: ['new.orbit.example', 'alt.orbit.example'],
        },
      },
      'routing/domains/alt.orbit.example.json': {
        value: {
          merchantId: MERCHANT_A,
          merchantSlug: 'orbit',
          scriptName: 'sf_a',
          buildDigest: DIGEST,
          claimedRoutes: ['/'],
          customDomain: 'alt.orbit.example',
        },
      },
      'routing/slugs/oversized.json': {
        size: 70_000,
        value: {
          merchantId: MERCHANT_A,
          merchantSlug: 'oversized',
          scriptName: 'sf_a',
          buildDigest: DIGEST,
        },
      },
    });
    expect(
      await resolveTenantDescriptor(
        { RELEASE_ASSETS: unauthorizedDomainBucket },
        { hostKind: 'custom-domain', hostname: 'old.orbit.example' }
      )
    ).toBeNull();

    const secondary = await resolveTenantDescriptor(
      { RELEASE_ASSETS: unauthorizedDomainBucket },
      { hostKind: 'custom-domain', hostname: 'alt.orbit.example' }
    );
    expect(secondary?.customDomain).toBe('alt.orbit.example');
    expect(secondary?.merchantId).toBe(MERCHANT_A);

    expect(
      await resolveTenantDescriptor(
        { RELEASE_ASSETS: unauthorizedDomainBucket },
        { hostKind: 'isolated', slug: 'oversized' }
      )
    ).toBeNull();
  });
});
