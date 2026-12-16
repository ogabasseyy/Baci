import { render } from '@testing-library/react';
import { isValidElement, type ReactElement, type ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  type CachedMerchant,
  getMerchantByIdentifier,
} from '@/lib/cached-data';
import type { buildMerchantTrustProfile } from '@/lib/storefront-trust/build-merchant-trust-profile';
import type { enrichMerchantReviewAuthority } from '@/lib/storefront-trust/enrich-merchant-review-authority';
import type { MerchantTrustProfile } from '@/lib/storefront-trust/merchant-trust-profile-types';
import type { MerchantAboutPage } from '@/types/about-page';

const mockAboutPageClient = vi.fn((_props: unknown) => (
  <div data-testid="about-client" />
));
const mockBuildMerchantTrustProfile = vi.fn<typeof buildMerchantTrustProfile>();
const mockEnrichMerchantReviewAuthority =
  vi.fn<typeof enrichMerchantReviewAuthority>();

vi.mock('@/lib/cached-data', () => ({
  getMerchantByIdentifier: vi.fn(),
}));

vi.mock('@/components/storefront/ogabassey/pages/about-us', () => ({
  OgabasseyV2AboutUs: vi.fn(() => null),
}));

vi.mock('../pages/about/about-page-client', () => ({
  AboutPageClient: (props: {
    aboutPage: MerchantAboutPage;
    legacyContent?: string;
  }) => {
    mockAboutPageClient(props);
    return <div data-testid="about-client" />;
  },
}));

vi.mock('@/lib/storefront-trust/build-merchant-trust-profile', () => ({
  buildMerchantTrustProfile: (
    ...args: Parameters<typeof buildMerchantTrustProfile>
  ) => mockBuildMerchantTrustProfile(...args),
}));

vi.mock('@/lib/storefront-trust/enrich-merchant-review-authority', () => ({
  enrichMerchantReviewAuthority: (
    ...args: Parameters<typeof enrichMerchantReviewAuthority>
  ) => mockEnrichMerchantReviewAuthority(...args),
}));

vi.mock('./about-json-ld', () => ({
  AboutJsonLd: () => null,
}));

const { default: AboutPage } = await import('./page');

type AsyncAboutContentComponent = (props: {
  params: Promise<{ slug: string }>;
}) => Promise<ReactNode> | ReactNode;

interface AboutContentElementProps {
  children: [
    ReactElement,
    ReactElement<
      { params: Promise<{ slug: string }> },
      AsyncAboutContentComponent
    >,
  ];
}

function makeMerchant(overrides: Partial<CachedMerchant>): CachedMerchant {
  return {
    id: 'merchant-1',
    business_name: 'Test Merchant',
    site_title: 'Test Merchant',
    site_tagline: 'Quality devices',
    site_description: 'Test storefront',
    business_type: 'electronics',
    logo_url: 'https://example.com/logo.png',
    phone: '+2348000000000',
    email: 'support@example.com',
    slug: 'test-merchant',
    business_address: 'Lagos, Nigeria',
    payout_currency: 'NGN',
    is_published: true,
    template_id: 'default',
    plan_tier: 'pro',
    premium_features: null,
    ...overrides,
  };
}

async function renderAboutContent(slug: string) {
  const tree = AboutPage({
    params: Promise.resolve({ slug }),
  });
  if (!isValidElement<AboutContentElementProps>(tree)) {
    throw new Error('Expected AboutPage to return a valid React element');
  }
  const contentEl = tree.props.children[1];
  if (typeof contentEl.type !== 'function') {
    throw new Error('Expected AboutContent component element');
  }
  const resolved = await contentEl.type(contentEl.props);
  return render(resolved);
}

describe('AboutPage generic merchant live review authority alignment', () => {
  beforeEach(() => {
    vi.mocked(getMerchantByIdentifier).mockReset();
    mockAboutPageClient.mockClear();
    mockBuildMerchantTrustProfile.mockReset();
    mockEnrichMerchantReviewAuthority.mockReset();
  });

  it('prefers live verified Google rating over legacy social_proof on generic storefronts', async () => {
    vi.mocked(getMerchantByIdentifier).mockResolvedValue(
      makeMerchant({
        id: 'merchant-2',
        slug: 'acme-store',
        business_name: 'Acme Store',
        about_page: {
          story: 'Built for everyday reliability.',
          social_proof: {
            years_in_business: 5,
            rating: 4.1,
            review_count: 12,
          },
        },
        pages: {},
      })
    );

    const baseProfile: MerchantTrustProfile = {
      socialLinks: {},
      derivedLinks: {},
      merchantReviewAuthority: {
        attributionLabel: 'Google Maps',
        placeId: 'ChIJ-test',
        googleMapsUrl: 'https://maps.google.com/?cid=123',
        reviewsSortedBy: 'relevance',
        source: 'google_maps',
      },
    };
    mockBuildMerchantTrustProfile.mockReturnValue(baseProfile);
    mockEnrichMerchantReviewAuthority.mockResolvedValue({
      ...baseProfile,
      merchantReviewAuthority: {
        attributionLabel: 'Google Maps',
        placeId: 'ChIJ-test',
        googleMapsUrl: 'https://maps.google.com/?cid=123',
        reviewsSortedBy: 'relevance',
        source: 'google_maps',
        rating: 4.8,
        totalReviews: 145,
      },
    });

    await renderAboutContent('acme-store');

    expect(mockAboutPageClient).toHaveBeenCalledWith(
      expect.objectContaining({
        aboutPage: expect.objectContaining({
          social_proof: {
            years_in_business: 5,
            rating: 4.8,
            review_count: 145,
          },
        }),
      })
    );
  });

  it('does not override legacy HTML about content when structured about fields are empty', async () => {
    vi.mocked(getMerchantByIdentifier).mockResolvedValue(
      makeMerchant({
        id: 'merchant-3',
        slug: 'legacy-store',
        business_name: 'Legacy Store',
        about_page: {},
        pages: { about: '<p>Legacy story</p>' },
      })
    );

    const baseProfile: MerchantTrustProfile = {
      socialLinks: {},
      derivedLinks: {},
      merchantReviewAuthority: {
        attributionLabel: 'Google Maps',
        placeId: 'ChIJ-test',
        reviewsSortedBy: 'relevance',
        source: 'google_maps',
      },
    };
    mockBuildMerchantTrustProfile.mockReturnValue(baseProfile);
    mockEnrichMerchantReviewAuthority.mockResolvedValue({
      ...baseProfile,
      merchantReviewAuthority: {
        attributionLabel: 'Google Maps',
        placeId: 'ChIJ-test',
        reviewsSortedBy: 'relevance',
        source: 'google_maps',
        rating: 4.7,
        totalReviews: 80,
      },
    });

    await renderAboutContent('legacy-store');

    expect(mockAboutPageClient).toHaveBeenCalledWith(
      expect.objectContaining({
        aboutPage: {},
        legacyContent: '<p>Legacy story</p>',
      })
    );
  });
});
