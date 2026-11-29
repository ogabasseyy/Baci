import { render } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { getMerchantByIdentifier } from '@/lib/cached-data';

const mockBuildMerchantTrustProfile = vi.fn();

vi.mock('@/lib/cached-data', () => ({
  getMerchantByIdentifier: vi.fn(),
}));

vi.mock('@/lib/sanitize-json-ld', () => ({
  safeJsonLdStringify: vi.fn((value: unknown) => JSON.stringify(value)),
}));

vi.mock('@/lib/storefront-trust/build-merchant-trust-profile', () => ({
  buildMerchantTrustProfile: (...args: unknown[]) =>
    mockBuildMerchantTrustProfile(...args),
}));

vi.mock('@/types/about-page', async () => {
  const actual =
    await vi.importActual<typeof import('@/types/about-page')>(
      '@/types/about-page'
    );
  return {
    ...actual,
    generateAboutPageJsonLd: vi.fn(actual.generateAboutPageJsonLd),
  };
});

const { AboutJsonLd } = await import('./about-json-ld');
const mockedGenerateAboutPageJsonLd = vi.mocked(
  (await import('@/types/about-page')).generateAboutPageJsonLd
);

describe('AboutJsonLd', () => {
  beforeEach(() => {
    vi.mocked(getMerchantByIdentifier).mockReset();
    mockBuildMerchantTrustProfile.mockReset();
    mockedGenerateAboutPageJsonLd.mockClear();
  });

  it('returns null without building JSON-LD when the merchant is unpublished', async () => {
    vi.mocked(getMerchantByIdentifier).mockResolvedValue({
      business_name: 'Private Store',
      is_published: false,
      about_page: { story: 'Unpublished draft story' },
      pages: {},
      slug: 'private-store',
      custom_domain: null,
      country: 'NG',
    } as unknown as Awaited<ReturnType<typeof getMerchantByIdentifier>>);

    const ui = await AboutJsonLd({
      params: Promise.resolve({ slug: 'private-store' }),
    });

    expect(ui).toBeNull();
    expect(mockBuildMerchantTrustProfile).not.toHaveBeenCalled();
    expect(mockedGenerateAboutPageJsonLd).not.toHaveBeenCalled();
  });

  it('renders schema.org AboutPage JSON-LD for a published merchant with about content', async () => {
    vi.mocked(getMerchantByIdentifier).mockResolvedValue({
      business_name: 'Published Store',
      is_published: true,
      about_page: { story: 'Public story' },
      pages: {},
      slug: 'published-store',
      custom_domain: null,
      country: 'NG',
    } as unknown as Awaited<ReturnType<typeof getMerchantByIdentifier>>);
    mockBuildMerchantTrustProfile.mockReturnValue({
      supportEmail: 'hello@published.example',
      socialLinks: {},
      derivedLinks: {},
    });

    const ui = await AboutJsonLd({
      params: Promise.resolve({ slug: 'published-store' }),
    });

    expect(ui).not.toBeNull();
    render(ui);

    const script = document.querySelector('script[type="application/ld+json"]');
    expect(script?.textContent).toContain('Public story');
    expect(mockedGenerateAboutPageJsonLd).toHaveBeenCalledTimes(1);
  });
});
