import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  OGABASSEY_APPLE_TOUCH_ICON_URL,
  OGABASSEY_DESCRIPTION,
  OGABASSEY_FAVICON_URL,
  OGABASSEY_SOCIAL_IMAGE_URL,
  OGABASSEY_TITLE,
  OGABASSEY_TWITTER_HANDLE,
  OGABASSEY_URL,
} from '@/config/ogabassey';
import {
  baseMerchant,
  generateMetadata,
  getRequestScopedMerchant,
  mockResolveOgabasseyHomeHeroShell,
  resetMetadataMocks,
} from './page-metadata.test-fixture';

describe('storefront homepage social previews and merchant identity', () => {
  beforeEach(resetMetadataMocks);

  it('emits the static OgaBassey metadata from the dynamic home route', async () => {
    const metadata = await generateMetadata({
      params: Promise.resolve({ slug: 'ogabassey' }),
    });

    expect(getRequestScopedMerchant).toHaveBeenCalledWith('ogabassey');
    expect(metadata.robots).toEqual({ index: true, follow: true });
    expect(metadata.title).toEqual({ absolute: OGABASSEY_TITLE });
    expect(metadata.description).toBe(OGABASSEY_DESCRIPTION);
    expect(metadata.applicationName).toBe('Ogabassey');
    expect(metadata.authors).toEqual([{ name: 'Ogabassey' }]);
    expect(metadata.keywords).toEqual([
      'Buy Smartphones in Nigeria',
      'Buy Laptops in Nigeria',
      'iPhone Price in Nigeria',
      'Samsung Price in Nigeria',
      'PlayStation 5 Nigeria',
      'MacBook Nigeria',
      'Gadget Store Lagos',
      'Ogabassey',
      'Swap Phones Lagos',
    ]);
    expect(metadata.alternates).toEqual({
      canonical: OGABASSEY_URL,
      languages: {
        'en-NG': OGABASSEY_URL,
        'x-default': OGABASSEY_URL,
      },
    });
    expect(metadata.openGraph).toEqual(
      expect.objectContaining({
        siteName: 'Ogabassey',
        images: [
          {
            alt: 'Ogabassey with a laptop, phone and headphones',
            type: 'image/jpeg',
            height: 630,
            url: OGABASSEY_SOCIAL_IMAGE_URL,
            width: 1200,
          },
        ],
      })
    );
    expect(metadata.twitter).toEqual(
      expect.objectContaining({
        card: 'summary_large_image',
        images: [
          {
            url: 'https://ogabassey.com/social/ogabassey-home-v1.jpg',
            alt: 'Ogabassey with a laptop, phone and headphones',
          },
        ],
        site: OGABASSEY_TWITTER_HANDLE,
        creator: OGABASSEY_TWITTER_HANDLE,
      })
    );
    expect(metadata.icons).toEqual({
      apple: OGABASSEY_APPLE_TOUCH_ICON_URL,
      icon: OGABASSEY_FAVICON_URL,
      shortcut: OGABASSEY_FAVICON_URL,
    });
  });

  it('uses the same static OgaBassey metadata for the local custom-domain route identifier', async () => {
    const metadata = await generateMetadata({
      params: Promise.resolve({ slug: 'ogabassey.com' }),
    });

    expect(getRequestScopedMerchant).toHaveBeenCalledWith('ogabassey.com');
    expect(metadata.alternates).toEqual(
      expect.objectContaining({
        canonical: OGABASSEY_URL,
      })
    );
  });

  it('emits merchant-country hreflang without Nigerian en-NG for storefronts outside Nigeria', async () => {
    vi.mocked(getRequestScopedMerchant).mockResolvedValue({
      ...baseMerchant,
      slug: 'ghana-store',
      custom_domain: 'ghana.example.com',
      country: 'GH',
    } as unknown as Awaited<ReturnType<typeof getRequestScopedMerchant>>);

    const metadata = await generateMetadata({
      params: Promise.resolve({ slug: 'ghana-store' }),
    });

    expect(metadata.alternates).toEqual({
      canonical: 'https://ghana.example.com',
      languages: {
        'en-GH': 'https://ghana.example.com',
        'x-default': 'https://ghana.example.com',
      },
    });
  });

  it('does not leak OgaBassey keywords into generic storefront metadata', async () => {
    vi.mocked(getRequestScopedMerchant).mockResolvedValue({
      ...baseMerchant,
      business_name: 'Ada Fashion',
      custom_domain: 'ada-fashion.example.com',
      site_title: 'Ada Fashion',
      slug: 'ada-fashion',
    } as unknown as Awaited<ReturnType<typeof getRequestScopedMerchant>>);

    const metadata = await generateMetadata({
      params: Promise.resolve({ slug: 'ada-fashion' }),
    });

    expect(metadata.title).toEqual({ absolute: 'Ada Fashion' });
    expect(metadata.keywords).toBeUndefined();
  });

  it('omits an unrelated Twitter handle from generic storefront metadata', async () => {
    vi.mocked(getRequestScopedMerchant).mockResolvedValue({
      ...baseMerchant,
      business_name: 'Ada Fashion',
      custom_domain: 'ada-fashion.example.com',
      site_title: 'Ada Fashion',
      slug: 'ada-fashion',
      social_media: { twitter: '@sxgtow' },
    } as unknown as Awaited<ReturnType<typeof getRequestScopedMerchant>>);

    const metadata = await generateMetadata({
      params: Promise.resolve({ slug: 'ada-fashion' }),
    });

    expect(metadata.twitter).not.toHaveProperty('site');
    expect(mockResolveOgabasseyHomeHeroShell).not.toHaveBeenCalled();
  });
});
