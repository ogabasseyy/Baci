import { describe, expect, it } from 'vitest';
import { PLATFORM_ROOT_ROUTE_SEGMENTS } from './platform-root-route-segments';

describe('PLATFORM_ROOT_ROUTE_SEGMENTS', () => {
  it('includes core platform routes and SEO landing prefixes', () => {
    expect(PLATFORM_ROOT_ROUTE_SEGMENTS.has('')).toBe(true);
    expect(PLATFORM_ROOT_ROUTE_SEGMENTS.has('for')).toBe(true);
    expect(PLATFORM_ROOT_ROUTE_SEGMENTS.has('compare')).toBe(true);
    expect(PLATFORM_ROOT_ROUTE_SEGMENTS.has('onboarding')).toBe(true);
  });

  it('does not include arbitrary merchant slugs', () => {
    expect(PLATFORM_ROOT_ROUTE_SEGMENTS.has('acme-store')).toBe(false);
  });
});
