import { render } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { getRequestScopedMerchant } from '@/lib/cached-data';
import { isValidMerchantIdentifier } from '@/lib/validation';
import { StorefrontPageContent } from './storefront-page-content';

vi.mock('next/headers', () => ({
  headers: vi.fn(async () => ({
    get: () => '/',
  })),
}));

vi.mock('next/navigation', () => ({
  notFound: vi.fn(() => {
    throw new Error('NEXT_NOT_FOUND');
  }),
}));

vi.mock('@/lib/cached-data', () => ({
  getRequestScopedMerchant: vi.fn(),
}));

vi.mock('@/lib/validation', () => ({
  isValidMerchantIdentifier: vi.fn(() => false),
}));

vi.mock(
  '@/components/storefront/experience/experience-server-boundary',
  () => ({
    ExperienceServerBoundary: ({ fallback }: { fallback: React.ReactNode }) =>
      fallback,
  })
);

vi.mock('./storefront-content', () => ({
  StorefrontContent: () => <div data-testid="storefront-content" />,
}));

function parseGraphNodes(container: HTMLElement): Record<string, unknown>[] {
  const script = container.querySelector('script[type="application/ld+json"]');
  expect(script?.textContent).toBeTruthy();
  const parsed = JSON.parse(script?.textContent ?? '{}') as {
    '@graph'?: Record<string, unknown>[];
  };
  return parsed['@graph'] ?? [];
}

describe('StorefrontPageContent', () => {
  it('throws notFound for invalid merchant identifiers', async () => {
    vi.mocked(isValidMerchantIdentifier).mockReturnValue(false);
    await expect(
      StorefrontPageContent({
        params: Promise.resolve({ slug: 'not a store' }),
      })
    ).rejects.toThrow('NEXT_NOT_FOUND');
  });

  it('never falls back to personal merchant email/phone when dedicated support contacts are unset', async () => {
    vi.mocked(isValidMerchantIdentifier).mockReturnValue(true);
    vi.mocked(getRequestScopedMerchant).mockResolvedValue({
      id: 'merchant-personal',
      slug: 'accra-tech',
      business_name: 'Accra Tech',
      is_published: true,
      country: 'GH',
      email: 'founder.private@gmail.com',
      phone: '+233201112222',
      support_email: null,
      support_phone: null,
      business_address: '14 Oxford Street, Osu, Accra',
      site_description: 'Electronics across Ghana.',
    } as never);

    const element = await StorefrontPageContent({
      params: Promise.resolve({ slug: 'accra-tech' }),
    });
    const { container } = render(element);
    const graph = parseGraphNodes(container);

    const org = graph.find((node) => node['@type'] === 'OnlineStore');
    const store = graph.find((node) => node['@type'] === 'Store');

    expect(org?.email).toBeUndefined();
    expect(org?.telephone).toBeUndefined();
    expect(store?.email).toBeUndefined();
    expect(store?.telephone).toBeUndefined();
    expect(store?.address).toEqual({
      '@type': 'PostalAddress',
      streetAddress: '14 Oxford Street',
      addressLocality: 'Osu',
      addressRegion: 'Accra',
      addressCountry: 'GH',
    });
  });

  it('publishes dedicated support contacts over distinct personal account contacts', async () => {
    vi.mocked(isValidMerchantIdentifier).mockReturnValue(true);
    vi.mocked(getRequestScopedMerchant).mockResolvedValue({
      id: 'merchant-support',
      slug: 'accra-tech',
      business_name: 'Accra Tech',
      is_published: true,
      country: 'GH',
      email: 'founder.private@gmail.com',
      phone: '+233201112222',
      support_email: 'help@accratech.gh',
      support_phone: '+233302999888',
      business_address: '14 Oxford Street, Osu, Accra',
    } as never);

    const element = await StorefrontPageContent({
      params: Promise.resolve({ slug: 'accra-tech' }),
    });
    const { container } = render(element);
    const graph = parseGraphNodes(container);

    const org = graph.find((node) => node['@type'] === 'OnlineStore');
    const store = graph.find((node) => node['@type'] === 'Store');

    expect(org?.email).toBe('help@accratech.gh');
    expect(org?.telephone).toBe('+233302999888');
    expect(store?.email).toBe('help@accratech.gh');
    expect(store?.telephone).toBe('+233302999888');
  });
});
