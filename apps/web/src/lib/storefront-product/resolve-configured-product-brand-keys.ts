import { generateSlug } from '@/lib/seo-utils';
import { getContextBrandKeys } from '@/lib/storefront-content/get-context-brand-keys';
import { isNonBrandPlaceholderKey } from '@/schemas/blog-guide-metadata';
import { getProductGuideBrandAliases } from './product-guide-brand-aliases';
export function resolveConfiguredProductBrandKeys(
  categorySlug: string,
  productBrand: string | null | undefined,
  productName: string,
  merchantBusinessName?: string | null
): {
  brandAliases: Record<string, readonly string[]>;
  configuredProductBrands: string[];
  normalizedBrands: string[];
  v2BrandKeys: string[];
} {
  const brandAliases = getProductGuideBrandAliases(categorySlug);
  const normalizedExplicitBrand = generateSlug(productBrand ?? '');
  const normalizedMerchantBrand = generateSlug(merchantBusinessName ?? '');
  const hasMeaningfulExplicitBrand =
    Boolean(normalizedExplicitBrand) &&
    !isNonBrandPlaceholderKey(normalizedExplicitBrand) &&
    normalizedExplicitBrand !== normalizedMerchantBrand;
  const productBrands =
    hasMeaningfulExplicitBrand && productBrand ? [productBrand] : [];
  const normalizedBrands = getContextBrandKeys(
    productBrands,
    [productName],
    brandAliases
  );
  const configuredProductBrands = normalizedBrands.filter(
    (brand) => brand in brandAliases
  );
  const explicitBrandClusterKeys =
    hasMeaningfulExplicitBrand && productBrand
      ? getContextBrandKeys([productBrand], [], brandAliases)
      : [];
  const v2BrandKeys = hasMeaningfulExplicitBrand
    ? Array.from(
        new Set([normalizedExplicitBrand, ...explicitBrandClusterKeys])
      )
    : configuredProductBrands;

  return {
    brandAliases,
    configuredProductBrands,
    normalizedBrands,
    v2BrandKeys,
  };
}
