import { render } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { PlatformSchemas } from './baci-landing-platform-schemas';

describe('PlatformSchemas', () => {
  it('emits Organization JSON-LD with contact details, contactPoint, and PostalAddress', () => {
    const { container } = render(<PlatformSchemas />);
    const script = container.querySelector(
      'script[type="application/ld+json"]'
    );
    expect(script?.textContent).toBeTruthy();

    const parsed = JSON.parse(script?.textContent ?? '{}') as {
      '@graph': Record<string, unknown>[];
    };
    const org = parsed['@graph'].find(
      (node) => node['@type'] === 'Organization'
    );

    expect(org).toBeDefined();
    expect(org?.['@type']).toBe('Organization');
    expect(org?.logo).toMatchObject({
      '@type': 'ImageObject',
      url: expect.stringMatching(/\/baci-logo\.png$/),
      width: 1024,
      height: 1024,
    });
    expect(org?.image).toMatch(/\/baci-logo\.png$/);
    expect(org?.email).toBe('support@usebaci.com');
    expect(org?.telephone).toBe('+2349169449282');
    expect(org?.contactPoint).toMatchObject({
      '@type': 'ContactPoint',
      email: 'support@usebaci.com',
      telephone: '+2349169449282',
      contactType: 'customer service',
    });
    expect(org?.address).toEqual({
      '@type': 'PostalAddress',
      addressLocality: 'Lagos',
      addressCountry: 'NG',
    });
  });
});
