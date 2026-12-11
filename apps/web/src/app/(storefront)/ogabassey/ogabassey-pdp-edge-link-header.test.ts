import { describe, expect, it } from 'vitest';
import { OGABASSEY_DOMAIN } from '@/config/ogabassey';
import { hasStaticOgabasseyPdpCdnPreconnect } from './ogabassey-pdp-edge-link-header';

describe('hasStaticOgabasseyPdpCdnPreconnect', () => {
  it('returns true for canonical ogabassey.com PDP slugs covered by next.config.ts', () => {
    expect(
      hasStaticOgabasseyPdpCdnPreconnect({
        slug: OGABASSEY_DOMAIN,
        productSlug: 'iphone-15-pro-max',
      })
    ).toBe(true);
    expect(
      hasStaticOgabasseyPdpCdnPreconnect({
        slug: ' OGABASSEY.COM ',
        productSlug: 'pixel-9',
      })
    ).toBe(true);
  });

  it('returns false for dotted product slugs excluded by next.config.ts PDP matcher', () => {
    expect(
      hasStaticOgabasseyPdpCdnPreconnect({
        slug: OGABASSEY_DOMAIN,
        productSlug: 'iphone-v1.2',
      })
    ).toBe(false);
    expect(
      hasStaticOgabasseyPdpCdnPreconnect({
        slug: OGABASSEY_DOMAIN,
        productSlug: null,
      })
    ).toBe(false);
  });

  it('returns false for non-ogabassey.com hosts and path tenants', () => {
    expect(
      hasStaticOgabasseyPdpCdnPreconnect({
        slug: 'teststore.usebaci.com',
        productSlug: 'iphone-15-pro-max',
      })
    ).toBe(false);
    expect(
      hasStaticOgabasseyPdpCdnPreconnect({
        slug: 'ogabassey',
        productSlug: 'iphone-15-pro-max',
      })
    ).toBe(false);
  });
});
