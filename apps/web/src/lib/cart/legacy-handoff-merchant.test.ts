import { describe, expect, it } from 'vitest';
import { buildLegacyHandoffMerchantRef } from './legacy-handoff-merchant';

describe('buildLegacyHandoffMerchantRef', () => {
  it('preserves customDomain and omits forceTrustedPlatformHost for standard merchants', () => {
    expect(
      buildLegacyHandoffMerchantRef({
        slug: 'ogabassey',
        customDomain: 'ogabassey.com',
      })
    ).toEqual({
      slug: 'ogabassey',
      customDomain: 'ogabassey.com',
      rootDomain: 'usebaci.com',
    });
  });

  it('defaults customDomain to null and respects explicit rootDomain', () => {
    expect(
      buildLegacyHandoffMerchantRef({
        slug: 'ogabassey',
        rootDomain: 'staging.usebaci.com',
      })
    ).toEqual({
      slug: 'ogabassey',
      customDomain: null,
      rootDomain: 'staging.usebaci.com',
    });
  });

  it('sets forceTrustedPlatformHost when edgeStorefrontEnabled is true', () => {
    expect(
      buildLegacyHandoffMerchantRef({
        slug: 'ogabassey',
        customDomain: 'ogabassey.com',
        edgeStorefrontEnabled: true,
      })
    ).toEqual({
      slug: 'ogabassey',
      customDomain: 'ogabassey.com',
      rootDomain: 'usebaci.com',
      forceTrustedPlatformHost: true,
    });
  });

  it('sets forceTrustedPlatformHost when explicitly requested', () => {
    expect(
      buildLegacyHandoffMerchantRef({
        slug: 'ogabassey',
        customDomain: 'ogabassey.com',
        forceTrustedPlatformHost: true,
      })
    ).toEqual({
      slug: 'ogabassey',
      customDomain: 'ogabassey.com',
      rootDomain: 'usebaci.com',
      forceTrustedPlatformHost: true,
    });
  });
});
