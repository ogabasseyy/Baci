import { describe, expect, it } from 'vitest';
import { buildStorefrontOrganizationProvider } from './build-storefront-organization-provider';

describe('buildStorefrontOrganizationProvider', () => {
  it('builds the Organization provider linked to #online-store', () => {
    expect(
      buildStorefrontOrganizationProvider('Ogabassey', 'https://ogabassey.com')
    ).toEqual({
      '@type': 'Organization',
      '@id': 'https://ogabassey.com/#online-store',
      name: 'Ogabassey',
      url: 'https://ogabassey.com',
    });
  });
});
