import { describe, expect, it } from 'vitest';
import {
  CATEGORY_CAROUSEL_IMAGE_HEIGHT,
  CATEGORY_CAROUSEL_IMAGE_SIZES,
  CATEGORY_CAROUSEL_IMAGE_WIDTH,
  CATEGORY_CAROUSEL_MAX_SRCSET_WIDTH,
  STOREFRONT_PRODUCT_CARD_IMAGE_DIMENSION,
  STOREFRONT_PRODUCT_CARD_IMAGE_SIZES,
  STOREFRONT_PRODUCT_CARD_MAX_SRCSET_WIDTH,
} from '@/components/storefront/ogabassey/components/product-grid-image-sizes';
import type { getCachedCategoryPageData } from '@/lib/cached-data';
import { resolveCategoryLeadPreloadTarget } from './resolve-category-lead-preload-target';

type CategoryPageData = Awaited<ReturnType<typeof getCachedCategoryPageData>>;

function makeRawProduct(overrides: Record<string, unknown>) {
  return {
    id: 'prod-1',
    name: 'Itel IT5033',
    slug: 'itel-it5033',
    description: 'Reliable feature phone',
    price: 25000,
    images: ['https://cdn.ogabassey.com/core-assets/products/itel-it5033.webp'],
    stock: 5,
    manage_stock: true,
    condition: 'new',
    category: 'Smartphones',
    category_slug: 'smartphones',
    ...overrides,
  };
}

describe('resolveCategoryLeadPreloadTarget', () => {
  it('selects carousel slide 0 dimensions when the featured carousel is shown', () => {
    const data = {
      isCollection: false,
      category: {
        id: 'cat-1',
        name: 'Smartphones',
        slug: 'smartphones',
        image_url: null,
      },
      products: [
        makeRawProduct({
          id: 'external',
          name: 'External Phone',
          slug: 'external-phone',
          images: ['https://example.com/external.jpg'],
          created_at: '2026-12-10T00:00:00Z',
        }),
        makeRawProduct({
          id: 'cdn-first',
          name: 'Itel IT5033',
          slug: 'itel-it5033',
          images: [
            'https://cdn.ogabassey.com/core-assets/products/itel-it5033.webp',
          ],
          created_at: '2026-12-09T00:00:00Z',
        }),
      ],
    } as unknown as CategoryPageData;

    expect(
      resolveCategoryLeadPreloadTarget({
        categorySlug: 'smartphones',
        country: 'NG',
        data,
        prioritizeFirstRowImages: true,
      })
    ).toEqual({
      src: 'https://cdn.ogabassey.com/core-assets/products/itel-it5033.webp',
      width: CATEGORY_CAROUSEL_IMAGE_WIDTH,
      height: CATEGORY_CAROUSEL_IMAGE_HEIGHT,
      sizes: CATEGORY_CAROUSEL_IMAGE_SIZES,
      maxSrcSetWidth: CATEGORY_CAROUSEL_MAX_SRCSET_WIDTH,
    });
  });

  it('falls back to fill category artwork when carousel has no product images', () => {
    const data = {
      isCollection: false,
      category: {
        id: 'cat-1',
        name: 'Smartphones',
        slug: 'smartphones',
        image_url:
          'https://cdn.ogabassey.com/categories/smartphones-banner.webp',
      },
      products: [
        makeRawProduct({
          images: [],
        }),
      ],
    } as unknown as CategoryPageData;

    expect(
      resolveCategoryLeadPreloadTarget({
        categorySlug: 'smartphones',
        country: 'NG',
        data,
        prioritizeFirstRowImages: true,
      })
    ).toEqual({
      src: 'https://cdn.ogabassey.com/categories/smartphones-banner.webp',
      fill: true,
      sizes: '100vw',
    });
  });

  it('selects the first grid product card for non-recency collections', () => {
    const data = {
      isCollection: true,
      name: 'Featured',
      products: [
        makeRawProduct({
          id: 'grid-1',
          images: [
            'https://cdn.ogabassey.com/core-assets/products/grid-first.webp',
          ],
        }),
      ],
    } as unknown as CategoryPageData;

    expect(
      resolveCategoryLeadPreloadTarget({
        categorySlug: 'featured',
        country: 'NG',
        data,
        prioritizeFirstRowImages: true,
      })
    ).toEqual({
      src: 'https://cdn.ogabassey.com/core-assets/products/grid-first.webp',
      width: STOREFRONT_PRODUCT_CARD_IMAGE_DIMENSION,
      height: STOREFRONT_PRODUCT_CARD_IMAGE_DIMENSION,
      sizes: STOREFRONT_PRODUCT_CARD_IMAGE_SIZES,
      maxSrcSetWidth: STOREFRONT_PRODUCT_CARD_MAX_SRCSET_WIDTH,
    });
  });

  it('returns null when only placeholders exist and priority is enabled', () => {
    const data = {
      isCollection: false,
      category: {
        id: 'cat-1',
        name: 'Smartphones',
        slug: 'smartphones',
        image_url: '/placeholder.svg',
      },
      products: [makeRawProduct({ images: ['/placeholder.svg'] })],
    } as unknown as CategoryPageData;

    expect(
      resolveCategoryLeadPreloadTarget({
        categorySlug: 'smartphones',
        country: 'NG',
        data,
        prioritizeFirstRowImages: true,
      })
    ).toBeNull();
  });
});
