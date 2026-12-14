import {
  findVariantSelectionMatches,
  normalizeCanonicalProductCondition,
  type ProductWithSelectionAxesLike,
  resolveVariantSelectionParamResolution,
} from '@baci/shared/lib';
import { canonicalizeVariantAxis } from '@/components/storefront/ogabassey/variant-attributes';
import type { ProductVariant } from '@/lib/products';
import {
  type CategoryProductRouteSearchParams,
  normalizeRouteProductVariants,
  type RouteSelectionProductInput,
} from './critical-variant-selection';

function normalizeSelectionParamKey(key: string): string {
  return key
    .trim()
    .toLowerCase()
    .replace(/[\s-]+/g, '_');
}

function hasNonEmptySearchParamValue(
  value: string | string[] | undefined
): boolean {
  if (Array.isArray(value)) {
    return value.some(
      (item) => typeof item === 'string' && item.trim().length > 0
    );
  }
  return typeof value === 'string' && value.trim().length > 0;
}

function hasRecognizedConditionParamValue(
  value: string | string[] | undefined
): boolean {
  if (Array.isArray(value)) {
    return value.some(
      (item) =>
        typeof item === 'string' &&
        Boolean(normalizeCanonicalProductCondition(item))
    );
  }
  return (
    typeof value === 'string' &&
    Boolean(normalizeCanonicalProductCondition(value))
  );
}
export function canonicalizeSelectionSearchParams(
  searchParams: CategoryProductRouteSearchParams
): CategoryProductRouteSearchParams {
  const normalized: CategoryProductRouteSearchParams = {};
  for (const [key, value] of Object.entries(searchParams)) {
    const axis = canonicalizeVariantAxis(key);
    const canonicalKey = axis === 'colour' ? 'color' : axis || key;
    if (!(canonicalKey in normalized)) {
      normalized[canonicalKey] = value;
    }
  }
  return normalized;
}

/**
 * Returns true when PDP searchParams carry any explicit variant, offer,
 * condition, or declared product attribute selection parameter, while keeping
 * unrelated campaign/attribution parameters (`utm_source`, `gclid`, etc.)
 * indexable under the clean canonical URL.
 */
export function hasExplicitPdpSelectionQueryParams(
  product: RouteSelectionProductInput,
  searchParams?: CategoryProductRouteSearchParams
): boolean {
  if (!searchParams) {
    return false;
  }

  for (const [key, rawValue] of Object.entries(searchParams)) {
    if (!hasNonEmptySearchParamValue(rawValue)) {
      continue;
    }
    const normalizedKey = normalizeSelectionParamKey(key);
    if (
      normalizedKey === 'offer_id' ||
      normalizedKey === 'offerid' ||
      normalizedKey === 'variant_id' ||
      normalizedKey === 'variantid'
    ) {
      return true;
    }
    if (
      normalizedKey === 'condition' &&
      hasRecognizedConditionParamValue(rawValue)
    ) {
      return true;
    }
  }

  const normalizedProduct = {
    ...product,
    ...(product.variants
      ? { variants: normalizeRouteProductVariants(product.variants) }
      : {}),
  };

  const typedProduct =
    normalizedProduct as unknown as ProductWithSelectionAxesLike<ProductVariant>;
  const resolution = resolveVariantSelectionParamResolution(
    typedProduct,
    canonicalizeSelectionSearchParams(searchParams)
  );
  if (!resolution.extracted.hasRecognizedSelectionParams) {
    return false;
  }
  if (resolution.extracted.hasAttributeParams) {
    return (
      findVariantSelectionMatches(
        typedProduct,
        { attributes: resolution.extracted.attributes },
        { includeOutOfStock: true }
      ).length > 0
    );
  }
  return resolution.matches.length > 0;
}
