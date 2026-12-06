import { hasCategoryRecentCarouselImage } from '../components/category-recent-carousel-images';
import type { Product } from '../types';
import { NON_RECENCY_COLLECTION_SLUGS } from './category-page-derivations';

/** Derive mutually exclusive carousel vs grid LCP/preload targets for initial category renders. */
export function resolveCategoryLeadMediaState({
  categorySlug,
  products,
  categoryImage,
  productsArePrePaginated,
  currentPage,
  currentPageNumber,
  prioritizeFirstRowImages,
  viewMode,
}: {
  categorySlug: string;
  products: Product[];
  categoryImage?: string | null;
  productsArePrePaginated: boolean;
  currentPage: number;
  currentPageNumber: number;
  prioritizeFirstRowImages: boolean;
  viewMode: 'grid' | 'list';
}) {
  // Later pages cannot represent the actual newest products in the category.
  const showFeaturedCarousel =
    !NON_RECENCY_COLLECTION_SLUGS.has(categorySlug.toLowerCase()) &&
    !(productsArePrePaginated && currentPage > 1) &&
    hasCategoryRecentCarouselImage(products, categoryImage);
  const prioritizeGridFirstRow =
    prioritizeFirstRowImages && !showFeaturedCarousel;
  const isInitialGridRender =
    viewMode === 'grid' &&
    (productsArePrePaginated || currentPageNumber === 1);

  return {
    showFeaturedCarousel,
    prioritizeGridFirstRow,
    preloadGridFirstCard: prioritizeGridFirstRow && isInitialGridRender,
  };
}
