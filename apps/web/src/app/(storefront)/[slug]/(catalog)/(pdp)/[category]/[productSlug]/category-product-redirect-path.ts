import { getProductUrl } from '@/lib/seo-utils';
import { isDomainIdentifier } from '@/lib/validation';
import { serializeRedirectSearchParams } from './category-product-redirect-query';

/**
 * Builds the canonical storefront PDP path for redirects, preserving explicit
 * query selection parameters when supplied.
 */
export function getCategoryProductRedirectTargetPath(
  storeSlug: string,
  product: {
    id: string;
    name: string;
    slug?: string;
    category?: string | null;
    categories?: { name?: string; slug?: string } | null;
    category_slug?: string;
  },
  searchParams?: Record<string, string | string[] | undefined>
): `/${string}` {
  const basePath = isDomainIdentifier(storeSlug) ? '' : `/${storeSlug}`;
  const productPath = getProductUrl(product);
  const base = `${basePath}${productPath}`;

  if (!searchParams) {
    return base as `/${string}`;
  }

  const serialized = serializeRedirectSearchParams(searchParams);
  return (serialized ? `${base}?${serialized}` : base) as `/${string}`;
}
