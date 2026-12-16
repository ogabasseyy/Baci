import { render } from '@testing-library/react';
import type { ReactElement } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { getMerchantByIdentifier } from '@/lib/cached-data';
import type { MerchantAboutPage } from '@/types/about-page';

const mockAboutPageClient = vi.fn((_props: unknown) => (
  <div data-testid="about-client" />
));
const mockBuildMerchantTrustProfile = vi.fn();
const mockEnrichMerchantReviewAuthority = vi.fn();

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
  buildMerchantTrustProfile: (...args: unknown[]) =>
    mockBuildMerchantTrustProfile(...args),
}));

vi.mock('@/lib/storefront-trust/enrich-merchant-review-authority', () => ({
  enrichMerchantReviewAuthority: (...args: unknown[]) =>
    mockEnrichMerchantReviewAuthority(...args),
}));

vi.mock('./about-json-ld', () => ({
  AboutJsonLd: () => null,
}));

const { default: AboutPage } = await import('./page');

async function renderAboutContent(slug: string) {
  const tree = AboutPage({
    params: Promise.resolve({ slug }),
  }) as ReactElement<{
    children: [
      ReactElement,
      ReactElement<{ params: Promise<{ slug: string }> }>,
    ];
  }>;
  const contentEl = tree.props.children[1];
  const contentComponent = contentEl.type as unknown as (props: {
    params: Promise<{ slug: string }>;
  }) => Promise<ReactElement | null>;
  const resolved = await contentComponent(contentEl.props);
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
    vi.mocked(getMerchantByIdentifier).mockResolvedValue({
      id: 'merchant-2',
      slug: 'acme-store',
      business_name: 'Acme Store',
      template_id: 'default',
      about_page: {
        story: 'Built for everyday reliability.',
        social_proof: {
          years_in_business: 5,
          rating: 4.1,
          review_count: 12,
        },
      },
      pages: {},
      is_published: true,
    } as unknown as Awaited<ReturnType<typeof getMerchantByIdentifier>>);

    const baseProfile = {
      derivedLinks: {},
      merchantReviewAuthority: {
        provider: 'google_places',
        placeId: 'ChIJ-test',
        googleMapsUrl: 'https://maps.google.com/?cid=123',
      },
    };
    mockBuildMerchantTrustProfile.mockReturnValue(baseProfile);
    mockEnrichMerchantReviewAuthority.mockResolvedValue({
      ...baseProfile,
      merchantReviewAuthority: {
        ...baseProfile.merchantReviewAuthority,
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
    vi.mocked(getMerchantByIdentifier).mockResolvedValue({
      id: 'merchant-3',
      slug: 'legacy-store',
      business_name: 'Legacy Store',
      template_id: 'default',
      about_page: {},
      pages: { about: '<p>Legacy story</p>' },
      is_published: true,
    } as unknown as Awaited<ReturnType<typeof getMerchantByIdentifier>>);

    const baseProfile = {
      derivedLinks: {},
      merchantReviewAuthority: {
        provider: 'google_places',
        placeId: 'ChIJ-test',
      },
    };
    mockBuildMerchantTrustProfile.mockReturnValue(baseProfile);
    mockEnrichMerchantReviewAuthority.mockResolvedValue({
      ...baseProfile,
      merchantReviewAuthority: {
        ...baseProfile.merchantReviewAuthority,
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
