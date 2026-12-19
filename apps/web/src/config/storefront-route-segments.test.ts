import { describe, expect, it } from 'vitest';
import { storefrontRouteSegments } from './storefront-route-segments';

describe('storefrontRouteSegments.shouldStripRetiredSlugPrefix', () => {
  it('protects referral links without reserving a product or a retired API prefix', () => {
    expect(storefrontRouteSegments.shouldStripRetiredSlugPrefix('r', 2)).toBe(
      false
    );
    expect(storefrontRouteSegments.shouldStripRetiredSlugPrefix('r', 3)).toBe(
      true
    );
    expect(
      storefrontRouteSegments.NON_CACHEABLE_STOREFRONT_FIRST_SEGMENTS.has('r')
    ).toBe(true);
    expect(storefrontRouteSegments.RESERVED_STOREFRONT_SEGMENTS.has('r')).toBe(
      false
    );
  });

  it('preserves the exact live unlock-orders page path', () => {
    expect(
      storefrontRouteSegments.shouldStripRetiredSlugPrefix('unlock-orders', 1)
    ).toBe(false);
  });

  it('allows a suffixed retired unlock-orders slug to redirect', () => {
    expect(
      storefrontRouteSegments.shouldStripRetiredSlugPrefix('unlock-orders', 2)
    ).toBe(true);
  });

  describe('bugfix: black-friday page was stripped as a retired slug', () => {
    it('preserves the exact live black-friday page path', () => {
      expect(
        storefrontRouteSegments.shouldStripRetiredSlugPrefix('black-friday', 1)
      ).toBe(false);
    });

    it('allows a suffixed retired black-friday slug to redirect', () => {
      expect(
        storefrontRouteSegments.shouldStripRetiredSlugPrefix('black-friday', 2)
      ).toBe(true);
    });
  });

  it('preserves other live storefront route roots', () => {
    expect(
      storefrontRouteSegments.shouldStripRetiredSlugPrefix('blog', 1)
    ).toBe(false);
  });

  it('strips a retired slug that does not collide with a live route', () => {
    expect(
      storefrontRouteSegments.shouldStripRetiredSlugPrefix('yodhashop', 2)
    ).toBe(true);
  });

  it('preserves platform routes on custom domains', () => {
    expect(
      storefrontRouteSegments.shouldStripRetiredSlugPrefix('auth', 2)
    ).toBe(false);
  });
});

it('preserves the exact app page and still redirects retired app prefixes', () => {
  expect(storefrontRouteSegments.shouldStripRetiredSlugPrefix('app', 1)).toBe(
    false
  );
  expect(storefrontRouteSegments.shouldStripRetiredSlugPrefix('app', 2)).toBe(
    true
  );
});
