import { SEARCH_RESULTS_CARD_IMAGE_SIZES } from '@/components/storefront/ogabassey/components/product-grid-image-sizes';
import type { StorefrontSearchProductsPage } from '@/lib/storefront-search';
import { ProductIndexCard } from '../products/product-index-card';
import { SearchCompareButton } from './search-compare-button';

interface SearchResultsGridProps {
  merchantSlug: string;
  pathPrefix: string;
  priceFormatter: Intl.NumberFormat;
  products: StorefrontSearchProductsPage['products'];
}

/**
 * Renders matched search products in a responsive grid with comparison actions.
 */
export function SearchResultsGrid({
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
          <div key={product.id}>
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
