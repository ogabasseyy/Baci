import { SEARCH_RESULTS_CARD_IMAGE_SIZES } from '@/components/storefront/ogabassey/components/product-grid-image-sizes';
import { STOREFRONT_PRODUCTS_PER_PAGE } from '@/lib/storefront-pagination';
import type { StorefrontSearchProductsPage } from '@/lib/storefront-search';
import { ProductIndexCard } from '../products/product-index-card';
import { SearchCompareButton } from './search-compare-button';

interface SearchResultsGridProps {
  page?: number;
  merchantSlug: string;
  pathPrefix: string;
  priceFormatter: Intl.NumberFormat;
  products: StorefrontSearchProductsPage['products'];
}

/**
 * Renders matched search products in a responsive grid with comparison actions.
 */
export function SearchResultsGrid({
  page = 1,
  merchantSlug,
  pathPrefix,
  priceFormatter,
  products,
}: SearchResultsGridProps) {
  return (
    <div className="oga-index-grid mt-4 grid grid-cols-2 gap-4 xl:grid-cols-3">
      {products.map((product, index) => {
        const formattedPrice =
          product.searchMatch && product.searchMatch.price === undefined
            ? 'Price unavailable'
            : priceFormatter.format(product.price);

        return (
          <div
            key={product.id}
            data-result-id={product.id}
            data-result-position={
              (page - 1) * STOREFRONT_PRODUCTS_PER_PAGE + index + 1
            }
          >
            <ProductIndexCard
              formattedPrice={formattedPrice}
              pathPrefix={pathPrefix}
              product={product}
              imagePriority={merchantSlug === 'ogabassey' && index === 0}
              imageLoading={
                merchantSlug === 'ogabassey' && index < 2 ? 'eager' : 'lazy'
              }
              imageFetchPriority={
                merchantSlug === 'ogabassey' && index < 2 ? 'high' : 'auto'
              }
              imageSizes={SEARCH_RESULTS_CARD_IMAGE_SIZES}
              modern
              footer={
                <SearchCompareButton
                  compact
                  product={product}
                  price={formattedPrice}
                />
              }
            />
          </div>
        );
      })}
    </div>
  );
}
