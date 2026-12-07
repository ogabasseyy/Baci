import { render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { OGABASSEY_DOMAIN } from '@/config/ogabassey';
import { OGABASSEY_TEMPLATE_ID } from '@/config/templates';
import { ResponsiveProductImageHint } from './responsive-product-image-hint';

const mockPrefetchDns = vi.fn();
const mockGetProductRouteControl = vi.fn();
const mockIsOgabasseyCdnImageUrl = vi.fn();

vi.mock(
  '@/app/(storefront)/ogabassey/ogabassey-pdp-product-resource-hints',
  () => ({
    OgabasseyPdpProductResourceHints: ({
      src,
      fetchPriority,
      omitCdnPreconnect,
    }: {
      src: string;
      fetchPriority?: string;
      omitCdnPreconnect?: boolean;
    }) => (
      <div
        data-testid="pdp-resource-hints"
        data-src={src}
        data-fetch-priority={fetchPriority}
        data-omit-cdn-preconnect={String(Boolean(omitCdnPreconnect))}
      />
    ),
  })
);

vi.mock(
  '@/components/storefront/ogabassey/config/storefront-resource-hints',
  () => ({
    prefetchOgabasseyCdnDns: () => mockPrefetchDns(),
  })
);

vi.mock('@/lib/ogabassey-cdn-image-url', () => ({
  isOgabasseyCdnImageUrl: (url: string) => mockIsOgabasseyCdnImageUrl(url),
}));

vi.mock('./category-product-route-control', () => ({
  getProductRouteControl: (
    slug: string,
    category: string,
    productSlug: string
  ) => mockGetProductRouteControl(slug, category, productSlug),
}));

describe('ResponsiveProductImageHint', () => {
  const validRoute = {
    result: {
      categoryMismatch: false,
      needsValuesRedirect: false,
      merchant: {
        is_published: true,
        template_id: OGABASSEY_TEMPLATE_ID,
      },
      product: {
        imageLarge: 'https://cdn.ogabassey.com/large.webp',
        image: 'https://cdn.ogabassey.com/small.webp',
      },
    },
  };

  beforeEach(() => {
    vi.clearAllMocks();
    mockGetProductRouteControl.mockResolvedValue(validRoute);
    mockIsOgabasseyCdnImageUrl.mockReturnValue(true);
  });

  it('returns null without prefetching DNS for non-Ogabassey domains', async () => {
    const result = await ResponsiveProductImageHint({
      params: Promise.resolve({
        slug: 'other-store',
        category: 'phones',
        productSlug: 'iphone',
      }),
    });

    expect(result).toBeNull();
    expect(mockPrefetchDns).not.toHaveBeenCalled();
    expect(mockGetProductRouteControl).not.toHaveBeenCalled();
  });

  it('renders low-priority resource hints using imageLarge on valid Ogabassey routes', async () => {
    const element = await ResponsiveProductImageHint({
      params: Promise.resolve({
        slug: OGABASSEY_DOMAIN.toUpperCase(),
        category: 'phones',
        productSlug: 'iphone',
      }),
    });

    expect(mockPrefetchDns).toHaveBeenCalledTimes(1);
    const { getByTestId } = render(element);
    expect(getByTestId('pdp-resource-hints')).toHaveAttribute(
      'data-src',
      'https://cdn.ogabassey.com/large.webp'
    );
    expect(screen.getByTestId('pdp-resource-hints')).toHaveAttribute(
      'data-fetch-priority',
      'low'
    );
    expect(screen.getByTestId('pdp-resource-hints')).toHaveAttribute(
      'data-omit-cdn-preconnect',
      'true'
    );
  });

  it('retains runtime preconnect for dotted product slugs outside edge header matcher', async () => {
    const element = await ResponsiveProductImageHint({
      params: Promise.resolve({
        slug: OGABASSEY_DOMAIN,
        category: 'phones',
        productSlug: 'iphone-v1.2',
      }),
    });

    const { getByTestId } = render(element);
    expect(getByTestId('pdp-resource-hints')).toHaveAttribute(
      'data-omit-cdn-preconnect',
      'false'
    );
  });

  it('falls back to product.image when imageLarge is missing', async () => {
    mockGetProductRouteControl.mockResolvedValueOnce({
      result: {
        ...validRoute.result,
        product: { image: 'https://cdn.ogabassey.com/fallback.webp' },
      },
    });

    const element = await ResponsiveProductImageHint({
      params: Promise.resolve({
        slug: OGABASSEY_DOMAIN,
        category: 'phones',
        productSlug: 'iphone',
      }),
    });

    render(element);
    expect(screen.getByTestId('pdp-resource-hints')).toHaveAttribute(
      'data-src',
      'https://cdn.ogabassey.com/fallback.webp'
    );
  });

  it('returns null when route is missing, mismatched, redirected, unpublished, or wrong template', async () => {
    const invalidResults = [
      null,
      {
        result: {
          merchant: validRoute.result.merchant,
          legacyRedirectTarget: {},
        },
      },
      { result: { ...validRoute.result, categoryMismatch: true } },
      { result: { ...validRoute.result, needsValuesRedirect: true } },
      {
        result: {
          ...validRoute.result,
          merchant: { ...validRoute.result.merchant, is_published: false },
        },
      },
      {
        result: {
          ...validRoute.result,
          merchant: { ...validRoute.result.merchant, template_id: 'default' },
        },
      },
    ];

    for (const candidate of invalidResults) {
      mockGetProductRouteControl.mockResolvedValueOnce(candidate);
      const result = await ResponsiveProductImageHint({
        params: Promise.resolve({
          slug: OGABASSEY_DOMAIN,
          category: 'phones',
          productSlug: 'iphone',
        }),
      });
      expect(result).toBeNull();
    }
  });

  it('returns null when image URL is missing or not an Ogabassey CDN URL', async () => {
    mockGetProductRouteControl.mockResolvedValueOnce({
      result: { ...validRoute.result, product: {} },
    });
    expect(
      await ResponsiveProductImageHint({
        params: Promise.resolve({
          slug: OGABASSEY_DOMAIN,
          category: 'phones',
          productSlug: 'iphone',
        }),
      })
    ).toBeNull();

    mockIsOgabasseyCdnImageUrl.mockReturnValueOnce(false);
    expect(
      await ResponsiveProductImageHint({
        params: Promise.resolve({
          slug: OGABASSEY_DOMAIN,
          category: 'phones',
          productSlug: 'iphone',
        }),
      })
    ).toBeNull();
  });
});
