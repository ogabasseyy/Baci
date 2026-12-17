import { getStorefrontAgentAvailability } from '@/lib/storefront-agent-availability';
import { STOREFRONT_PRODUCTS_PER_PAGE } from '@/lib/storefront-pagination';
import type { StorefrontCategoryProduct } from './category-page-content-helpers';
import { ListingPriceGuide } from './listing-price-guide';

interface Props {
  merchantSlug: string;
  currencyCode: string;
  currentPage: number;
  filtered: boolean;
  failed?: boolean;
  categoryName: string;
  categoryPageProducts: StorefrontCategoryProduct[];
  baseUrl: string;
}
export function CategoryPriceGuide({
  merchantSlug,
  currencyCode,
  currentPage,
  filtered,
  failed,
  categoryName,
  categoryPageProducts,
  baseUrl,
}: Props) {
  if (
    merchantSlug !== 'ogabassey' ||
    currencyCode !== 'NGN' ||
    currentPage !== 1 ||
    filtered ||
    failed
  )
    return null;
  return (
    <ListingPriceGuide
      label={categoryName}
      products={categoryPageProducts
        .slice(0, STOREFRONT_PRODUCTS_PER_PAGE)
        .map((product) => ({
          ...product,
          id: String(product.id),
          slug: product.slug ?? '',
          condition: product.condition ?? '',
          price: product.rawPrice,
          availability:
            getStorefrontAgentAvailability({
              manage_stock: product.manage_stock,
              stock: product.stock,
            }).availability === 'in_stock'
              ? ('InStock' as const)
              : ('OutOfStock' as const),
        }))}
      prefix={baseUrl}
    />
  );
}
