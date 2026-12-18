import { render } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { getMerchantByIdentifier } from '@/lib/cached-data';

const mockBuildMerchantTrustProfile = vi.fn();
const mockEnrichMerchantReviewAuthority = vi.fn();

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

vi.mock('@/lib/storefront-trust/enrich-merchant-review-authority', () => ({
  enrichMerchantReviewAuthority: (...args: unknown[]) =>
    mockEnrichMerchantReviewAuthority(...args),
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
    mockEnrichMerchantReviewAuthority.mockReset();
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

  it('emits AboutPage JSON-LD with enriched Google AggregateRating for the Ogabassey template even when DB about_page is empty', async () => {
    vi.mocked(getMerchantByIdentifier).mockResolvedValue({
      business_name: 'Ogabassey',
      is_published: true,
      template_id: 'ogabassey',
      about_page: {
        social_proof: {
          rating: 4.1,
          review_count: 12,
        },
      },
      pages: {},
      slug: 'ogabassey',
      custom_domain: 'ogabassey.com',
      country: 'NG',
    } as unknown as Awaited<ReturnType<typeof getMerchantByIdentifier>>);
    mockBuildMerchantTrustProfile.mockReturnValue({
      supportEmail: 'support@ogabassey.com',
      socialLinks: {},
      derivedLinks: {},
      merchantReviewAuthority: {
        attributionLabel: 'Google Maps',
        placeId: 'ChIJychoUsKNOxARHWCwVgvx670',
        reviewsSortedBy: 'relevance',
        source: 'google_maps',
      },
    });
    mockEnrichMerchantReviewAuthority.mockResolvedValue({
      supportEmail: 'support@ogabassey.com',
      socialLinks: {},
      derivedLinks: {},
      merchantReviewAuthority: {
        attributionLabel: 'Google Maps',
        googleMapsUrl: 'https://maps.google.com/?cid=13685296923696717853',
        placeId: 'ChIJychoUsKNOxARHWCwVgvx670',
        rating: 4.6,
        reviewsSortedBy: 'relevance',
        source: 'google_maps',
        totalReviews: 269,
      },
    });

    const ui = await AboutJsonLd({
      params: Promise.resolve({ slug: 'ogabassey' }),
    });

    expect(ui).not.toBeNull();
    render(ui);

    const scripts = document.querySelectorAll(
      'script[type="application/ld+json"]'
    );
    const parsed = JSON.parse(
      scripts[scripts.length - 1]?.textContent || '{}'
    ) as {
      '@type': string;
      mainEntity: {
        description?: string;
        aggregateRating?: Record<string, unknown>;
      };
    };
    expect(parsed['@type']).toBe('AboutPage');
    expect(parsed.mainEntity.description).toContain(
      'Ogabassey Services Limited'
    );
    expect(parsed.mainEntity.aggregateRating).toEqual({
      '@type': 'AggregateRating',
      ratingValue: 4.6,
      reviewCount: 269,
      bestRating: 5,
      worstRating: 1,
    });
  });
});
