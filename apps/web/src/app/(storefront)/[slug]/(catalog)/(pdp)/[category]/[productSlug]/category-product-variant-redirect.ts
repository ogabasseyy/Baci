import { permanentRedirect } from 'next/navigation';
import type { Product } from '@/lib/products';
import { getCategoryProductRedirectTargetPath } from './category-product-redirect-path';
import {
  type CategoryProductRouteSearchParams,
  shouldRedirectVariantSelectionParams,
} from './critical-variant-selection';

/**
 * Permanently redirects ambiguous, attribute-only, or unmatched variant query
 * parameters back to the canonical product path without query parameters.
 */
export function redirectInvalidCategoryProductVariantParams(
  storeSlug: string,
  product: Product,
  searchParams: CategoryProductRouteSearchParams
): void {
  if (shouldRedirectVariantSelectionParams(product, searchParams)) {
    permanentRedirect(getCategoryProductRedirectTargetPath(storeSlug, product));
  }
}
