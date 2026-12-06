import type { getCachedStorefrontProductIndex } from '@/lib/cached-storefront-product-index';
import { ProductIndexCard } from './product-index-card';

export function ProductsCatalogGrid({
  formatPrice,
  pathPrefix,
  prioritizeFirstImage,
  products,
  rangeStart,
  totalCount,
}: {
  formatPrice: (price: number) => string;
  pathPrefix: string;
  prioritizeFirstImage: boolean;
  products: Awaited<
    ReturnType<typeof getCachedStorefrontProductIndex>
  >['products'];
  rangeStart: number;
  totalCount: number;
}) {
  return (
    <section aria-labelledby="products-catalog-heading" className="mt-10">
      <h2 id="products-catalog-heading" className="sr-only">
        Product Catalog
      </h2>
      {/* biome-ignore lint/a11y/useSemanticElements: WAI-ARIA group container for product card positions. */}
      <div
        role="group"
        aria-labelledby="products-catalog-heading"
        className="oga-index-grid grid grid-cols-2 gap-4 md:grid-cols-3 lg:grid-cols-4"
      >
        {products.map((product, index) => (
          <ProductIndexCard
            key={product.id}
            formattedPrice={formatPrice(product.price)}
            pathPrefix={pathPrefix}
            imagePriority={prioritizeFirstImage && index === 0}
            imageLoading={
              prioritizeFirstImage && index < 4 ? 'eager' : undefined
            }
            posInSet={rangeStart + index}
            product={product}
            setSize={totalCount}
          />
        ))}
      </div>
    </section>
  );
}
