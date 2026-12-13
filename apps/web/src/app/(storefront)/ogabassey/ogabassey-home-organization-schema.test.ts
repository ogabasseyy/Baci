import { describe, expect, it } from 'vitest';
import { OGABASSEY_DESCRIPTION } from '@/config/ogabassey';
import {
  buildOrganizationGraphSchema,
  type OgabasseyMerchant,
} from './ogabassey-home-organization-schema';
import { mockSectionMerchant } from './ogabassey-home-section.test-fixtures';

function merchantWith(
  overrides: Partial<OgabasseyMerchant>
): OgabasseyMerchant {
  return { ...mockSectionMerchant, ...overrides } as OgabasseyMerchant;
}

describe('buildOrganizationGraphSchema', () => {
  it('emits organization and website nodes without an address', () => {
    const schema = buildOrganizationGraphSchema(merchantWith({}));

    expect(schema['@context']).toBe('https://schema.org');
    expect(schema['@graph']).toHaveLength(2);
  });

  it('adds the local-business node when the merchant has an address', () => {
    const schema = buildOrganizationGraphSchema(
      merchantWith({ business_address: '12 Allen Avenue, Ikeja' })
    );

    expect(schema['@graph']).toHaveLength(3);
  });

  it('falls back to OGABASSEY_DESCRIPTION when site_description and site_tagline are missing', () => {
    const schema = buildOrganizationGraphSchema(
      merchantWith({
        site_description: '',
        site_tagline: '',
      })
    );

    const orgNode = schema['@graph'].find(
      (node): node is typeof node & { description?: string } =>
        typeof node === 'object' &&
        node !== null &&
        '@type' in node &&
        node['@type'] === 'OnlineStore'
    );

    expect(orgNode?.description).toBe(OGABASSEY_DESCRIPTION);
  });

  it('publishes only dedicated support contacts and omits personal account email/phone when support contacts are absent', () => {
    const schemaWithSupportPhone = buildOrganizationGraphSchema(
      merchantWith({
        business_address: '12 Allen Avenue, Ikeja',
        phone: '+2348011111111',
        support_phone: '+2348099999999',
      })
    );

    const localBusiness = schemaWithSupportPhone['@graph'].find(
      (node): node is typeof node & { telephone?: string } =>
        typeof node === 'object' &&
        node !== null &&
        '@type' in node &&
        node['@type'] === 'Store'
    );

    expect(localBusiness?.telephone).toBe('+2348099999999');

    const schemaWithPersonalContactsOnly = buildOrganizationGraphSchema(
      merchantWith({
        business_address: '12 Allen Avenue, Ikeja',
        email: 'owner.personal@gmail.com',
        phone: '+2348011111111',
        support_email: null,
        support_phone: null,
      })
    );

    const orgWithoutSupport = schemaWithPersonalContactsOnly['@graph'].find(
      (node): node is Record<string, unknown> =>
        typeof node === 'object' &&
        node !== null &&
        '@type' in node &&
        node['@type'] === 'OnlineStore'
    );
    const localBusinessWithoutSupport = schemaWithPersonalContactsOnly[
      '@graph'
    ].find(
      (node): node is Record<string, unknown> =>
        typeof node === 'object' &&
        node !== null &&
        '@type' in node &&
        node['@type'] === 'Store'
    );

    expect(orgWithoutSupport?.email).toBeUndefined();
    expect(orgWithoutSupport?.telephone).toBeUndefined();
    expect(localBusinessWithoutSupport?.email).toBeUndefined();
    expect(localBusinessWithoutSupport?.telephone).toBeUndefined();
  });

  it('prefers support_email over personal account email on OnlineStore and emits structured PostalAddress on Store', () => {
    const schema = buildOrganizationGraphSchema(
      merchantWith({
        email: 'owner@yahoo.co.uk',
        support_email: 'support@ogabassey.com',
        registered_address: {
          street: '2 Olaide Tomori St',
          city: 'Ikeja',
          state: 'Lagos',
          postal_code: '100271',
          country: 'Nigeria',
        },
        business_address: 'Old Address',
      })
    );

    const orgNode = schema['@graph'].find(
      (node): node is Record<string, unknown> =>
        typeof node === 'object' &&
        node !== null &&
        '@type' in node &&
        node['@type'] === 'OnlineStore'
    );
    const storeNode = schema['@graph'].find(
      (node): node is Record<string, unknown> =>
        typeof node === 'object' &&
        node !== null &&
        '@type' in node &&
        node['@type'] === 'Store'
    );

    expect(orgNode?.email).toBe('support@ogabassey.com');
    expect(storeNode?.address).toEqual({
      '@type': 'PostalAddress',
      streetAddress: '2 Olaide Tomori St',
      addressLocality: 'Ikeja',
      addressRegion: 'Lagos',
      postalCode: '100271',
      addressCountry: 'NG',
    });
  });
});
