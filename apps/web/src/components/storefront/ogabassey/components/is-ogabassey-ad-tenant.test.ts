import { describe, expect, it } from 'vitest';
import { isOgabasseyAdTenant } from './is-ogabassey-ad-tenant';

describe('isOgabasseyAdTenant', () => {
  it('accepts ogabassey slug and custom domain case-insensitively', () => {
    expect(isOgabasseyAdTenant('ogabassey')).toBe(true);
    expect(isOgabasseyAdTenant('OGABASSEY')).toBe(true);
    expect(isOgabasseyAdTenant('ogabassey.com')).toBe(true);
  });

  it('rejects nullish, empty, and third-party merchant slugs', () => {
    expect(isOgabasseyAdTenant(undefined)).toBe(false);
    expect(isOgabasseyAdTenant(null)).toBe(false);
    expect(isOgabasseyAdTenant('')).toBe(false);
    expect(isOgabasseyAdTenant('other-store')).toBe(false);
    expect(isOgabasseyAdTenant('otherstore.com')).toBe(false);
  });
});
