import {
  effectiveLaunchPins,
  LAUNCH_CAROUSEL_LIMIT,
  OGABASSEY_LAUNCH_PINS_SINCE,
  OGABASSEY_PINNED_LAUNCH_SLUGS,
  selectLaunchProducts,
} from '@baci/shared/storefront';
import {
  cleanUsableImage,
  usableImageUrl,
} from '@/components/storefront/ogabassey/components/category-recent-carousel-images';
import {
  CATEGORY_CAROUSEL_IMAGE_HEIGHT,
  CATEGORY_CAROUSEL_IMAGE_SIZES,
  CATEGORY_CAROUSEL_IMAGE_WIDTH,
  CATEGORY_CAROUSEL_MAX_SRCSET_WIDTH,
  STOREFRONT_PRODUCT_CARD_IMAGE_DIMENSION,
  STOREFRONT_PRODUCT_CARD_IMAGE_SIZES,
  STOREFRONT_PRODUCT_CARD_MAX_SRCSET_WIDTH,
} from '@/components/storefront/ogabassey/components/product-grid-image-sizes';
import { resolveCategoryLeadMediaState } from '@/components/storefront/ogabassey/pages/resolve-category-lead-media-state';
import type { Product } from '@/components/storefront/ogabassey/types';
import type { getCachedCategoryPageData } from '@/lib/cached-data';
import { preferFirstPartyCdnLeadItem } from '@/lib/prefer-first-party-cdn-lead-item';
import { STOREFRONT_PRODUCTS_PER_PAGE } from '@/lib/storefront-pagination';
import type { ListingLeadImagePreloadTarget } from '../emit-listing-lead-image-preload';
import {
  getCategoryPageProductSlots,
  toClientCategoryPageProducts,
} from './category-page-content-helpers';
import { resolveCategoryPageProductGroups } from './category-page-product-groups';

type CategoryPageData = Awaited<ReturnType<typeof getCachedCategoryPageData>>;

interface CategoryLaunchCandidate {
  created_at?: string | null;
  category?: string;
  category_slug?: string;
  imageUrl: string;
  product: Product;
  slug?: string;
}

/**
 * Mirrors `CategoryPage` + `CategoryRecentCarousel` lead-image selection on page 1
 * so `<CategoryLeadImagePreload>` emits the exact `<head>` preload needed by the
 * suspended category body without awaiting `searchParams`.
 */
export function resolveCategoryLeadPreloadTarget({
  categorySlug,
  country,
  data,
  prioritizeFirstRowImages,
}: {
  categorySlug: string;
  country: string | null | undefined;
  data: CategoryPageData;
  prioritizeFirstRowImages: boolean;
}): ListingLeadImagePreloadTarget | null {
  const productSlots = getCategoryPageProductSlots(data);
  const { categoryPageProducts, productsArePrePaginated } =
    resolveCategoryPageProductGroups({
      category: categorySlug,
      country,
      data,
      hubProducts: [],
      pageStartIndex: 0,
      perPage: STOREFRONT_PRODUCTS_PER_PAGE,
      productSlots,
    });
  const clientProducts = toClientCategoryPageProducts(categoryPageProducts);
  const categoryImage = !data.isCollection
    ? data.category?.image_url
    : undefined;

  const { showFeaturedCarousel, preloadGridFirstCard } =
    resolveCategoryLeadMediaState({
      categorySlug,
      products: clientProducts,
      categoryImage,
      productsArePrePaginated: Boolean(productsArePrePaginated),
      currentPage: 1,
      currentPageNumber: 1,
      prioritizeFirstRowImages,
      viewMode: 'grid',
    });

  if (showFeaturedCarousel) {
    const candidates: CategoryLaunchCandidate[] = clientProducts.flatMap(
      (product) => {
        const imageUrl = usableImageUrl(product);
        if (!imageUrl) {
          return [];
        }
        return [
          {
            created_at: product.created_at,
            category: product.category,
            category_slug: product.category_slug ?? product.categorySlug,
            imageUrl,
            product,
            slug: product.slug,
          },
        ];
      }
    );

    const launchPins = effectiveLaunchPins(
      candidates,
      OGABASSEY_PINNED_LAUNCH_SLUGS,
      OGABASSEY_LAUNCH_PINS_SINCE
    );
    const [leadProduct] = preferFirstPartyCdnLeadItem(
      selectLaunchProducts(candidates, {
        pinned: launchPins,
        limit: LAUNCH_CAROUSEL_LIMIT,
      }),
      (entry) => entry.imageUrl
    );

    if (leadProduct) {
      return {
        src: leadProduct.imageUrl,
        width: CATEGORY_CAROUSEL_IMAGE_WIDTH,
        height: CATEGORY_CAROUSEL_IMAGE_HEIGHT,
        sizes: CATEGORY_CAROUSEL_IMAGE_SIZES,
        maxSrcSetWidth: CATEGORY_CAROUSEL_MAX_SRCSET_WIDTH,
      };
    }

    const fallbackImage = cleanUsableImage(categoryImage);
    if (fallbackImage) {
      return {
        src: fallbackImage,
        fill: true,
        sizes: '100vw',
      };
    }

    return null;
  }

  if (preloadGridFirstCard) {
    const firstCardImage = cleanUsableImage(clientProducts[0]?.image);
    if (!firstCardImage) {
      return null;
    }

    return {
      src: firstCardImage,
      width: STOREFRONT_PRODUCT_CARD_IMAGE_DIMENSION,
      height: STOREFRONT_PRODUCT_CARD_IMAGE_DIMENSION,
      sizes: STOREFRONT_PRODUCT_CARD_IMAGE_SIZES,
      maxSrcSetWidth: STOREFRONT_PRODUCT_CARD_MAX_SRCSET_WIDTH,
    };
  }

  return null;
}
