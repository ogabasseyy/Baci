import { productSchemaOfferShippingEligibility } from '@/lib/product-schema-offer-shipping-eligibility';
import type { Product } from '@/lib/products';
import { productWeightToKg } from '@/lib/shipping/product-weight-to-kg';

/**
 * Matches live checkout catalog hydration (`hydrateQuoteItemFromCatalog` in
 * `apps/web/src/lib/shipping/hydrate-quote-catalog-item.ts`), which bills
 * `weightKg ?? 1` whenever `products.weight_value` is unconfigured (`null`).
 */
export const CHECKOUT_DEFAULT_PRODUCT_WEIGHT_KG = 1;

const INLINE_WEIGHT_PATTERN =
  /^\s*(\d+(?:\.\d+)?)\s*(kg|kgs|kilogram|kilograms|g|gram|grams|lb|lbs|pound|pounds|oz|ounce|ounces)\s*$/i;

const PACK_VARYING_ATTRIBUTE_KEYS = new Set([
  'pack_size',
  'pack',
  'bundle',
  'quantity',
]);

type VariantWeightCandidate = NonNullable<Product['variants']>[number] & {
  weight?: number | string | null;
  weight_kg?: number | string | null;
  weight_unit?: string | null;
  weight_value?: number | string | null;
};

export interface ProductSchemaWeightBoundsKg {
  minWeightKg: number;
  maxWeightKg: number;
}

function parseInlineWeightKg(raw: string): number | null {
  const match = INLINE_WEIGHT_PATTERN.exec(raw);
  if (!match) return null;
  return productWeightToKg(match[1], match[2]);
}

function hasNonEmptyWeightInput(value: unknown): boolean {
  if (value === null || value === undefined) return false;
  if (typeof value === 'string') return value.trim().length > 0;
  return true;
}

function resolveSingleVariantWeightKg(
  variant: VariantWeightCandidate,
  fallbackWeightKg: number
): { hasExplicitWeightSignal: boolean; weightKg: number | null } {
  if (hasNonEmptyWeightInput(variant.weight_kg)) {
    return {
      hasExplicitWeightSignal: true,
      weightKg: productWeightToKg(variant.weight_kg, 'kg'),
    };
  }
  if (hasNonEmptyWeightInput(variant.weight_value)) {
    return {
      hasExplicitWeightSignal: true,
      weightKg: productWeightToKg(
        variant.weight_value,
        variant.weight_unit ?? 'kg'
      ),
    };
  }
  if (hasNonEmptyWeightInput(variant.weight)) {
    const parsed =
      typeof variant.weight === 'string'
        ? (parseInlineWeightKg(variant.weight) ??
          productWeightToKg(variant.weight, variant.weight_unit ?? 'kg'))
        : productWeightToKg(variant.weight, variant.weight_unit ?? 'kg');
    return { hasExplicitWeightSignal: true, weightKg: parsed };
  }

  for (const [rawKey, rawValue] of Object.entries(variant.attributes ?? {})) {
    const normalizedKey = rawKey
      .trim()
      .toLowerCase()
      .replace(/[\s-]+/g, '_');
    if (
      normalizedKey === 'weight' ||
      normalizedKey === 'net_weight' ||
      normalizedKey === 'gross_weight' ||
      normalizedKey === 'parcel_weight'
    ) {
      return {
        hasExplicitWeightSignal: true,
        weightKg:
          parseInlineWeightKg(rawValue) ?? productWeightToKg(rawValue, 'kg'),
      };
    }
  }

  return { hasExplicitWeightSignal: false, weightKg: fallbackWeightKg };
}

function hasPurchasableNonVariantOffer(product: Product): boolean {
  if (Array.isArray(product.offers) && product.offers.length > 0) {
    return product.offers.some((offer) =>
      productSchemaOfferShippingEligibility.isConditionOfferEligible(
        product,
        offer
      )
    );
  }
  return productSchemaOfferShippingEligibility.isBaseProductOfferEligible(
    product
  );
}

/**
 * Resolves checkout-parity parcel weight bounds `[minWeightKg, maxWeightKg]`
 * for PDP GIGL schema shipping quotes:
 * - Uses `product.weight_value` when configured (failing closed on malformed
 *   non-empty values), or checkout's `1 kg` catalog hydration default when
 *   `product.weight_value` is `null`/`undefined` (raising `maxWeightKg` if
 *   `product_key_specs.weight_g` exceeds `1 kg`).
 * - Excludes out-of-stock variants and fails closed when purchasable variants
 *   vary along `pack`/`bundle`/`quantity` axes without explicit variant weights.
 */
export function resolveProductSchemaWeightBoundsKg(
  product: Product
): ProductSchemaWeightBoundsKg | null {
  const hasRawParentWeight = hasNonEmptyWeightInput(product.weight_value);
  const explicitParentWeightKg = productWeightToKg(
    product.weight_value,
    product.weight_unit
  );
  if (hasRawParentWeight && explicitParentWeightKg === null) {
    return null;
  }

  const checkoutParentWeightKg =
    explicitParentWeightKg ?? CHECKOUT_DEFAULT_PRODUCT_WEIGHT_KG;
  const specWeightKg = productWeightToKg(
    product.product_key_specs?.weight_g,
    'g'
  );
  const physicalCeilingParentKg =
    explicitParentWeightKg === null &&
    specWeightKg !== null &&
    specWeightKg > checkoutParentWeightKg
      ? specWeightKg
      : checkoutParentWeightKg;

  const allVariants = (product.variants ?? []) as VariantWeightCandidate[];
  if (allVariants.length === 0) {
    return hasPurchasableNonVariantOffer(product)
      ? {
          minWeightKg: Math.round(checkoutParentWeightKg * 10_000) / 10_000,
          maxWeightKg: Math.round(physicalCeilingParentKg * 10_000) / 10_000,
        }
      : null;
  }

  const relevantVariants = allVariants.filter((variant) =>
    productSchemaOfferShippingEligibility.isVariantOfferEligible(
      product,
      variant
    )
  );
  if (relevantVariants.length === 0) {
    return null;
  }

  const packSignatureValues = new Set<string>();
  const resolvedVariantWeights: number[] = [];
  let everyVariantHasExplicitWeight = true;

  for (const variant of relevantVariants) {
    for (const [rawKey, rawValue] of Object.entries(variant.attributes ?? {})) {
      const normalizedKey = rawKey
        .trim()
        .toLowerCase()
        .replace(/[\s-]+/g, '_');
      if (PACK_VARYING_ATTRIBUTE_KEYS.has(normalizedKey)) {
        packSignatureValues.add(
          `${normalizedKey}:${rawValue.trim().toLowerCase()}`
        );
      }
    }

    const { hasExplicitWeightSignal, weightKg } = resolveSingleVariantWeightKg(
      variant,
      checkoutParentWeightKg
    );
    if (weightKg === null) {
      return null;
    }
    if (!hasExplicitWeightSignal) {
      everyVariantHasExplicitWeight = false;
    }
    resolvedVariantWeights.push(weightKg);
  }

  if (packSignatureValues.size > 1 && !everyVariantHasExplicitWeight) {
    return null;
  }

  return {
    minWeightKg:
      Math.round(
        Math.min(checkoutParentWeightKg, ...resolvedVariantWeights) * 10_000
      ) / 10_000,
    maxWeightKg:
      Math.round(
        Math.max(physicalCeilingParentKg, ...resolvedVariantWeights) * 10_000
      ) / 10_000,
  };
}

/**
 * Resolves a single uniform parcel weight in kilograms when all purchasable
 * offers share the exact same checkout/variant weight (including checkout's
 * `1 kg` default when `weight_value` is `null`), or `null` when weights span a
 * range or fail validation.
 */
export function resolveUniformProductSchemaWeightKg(
  product: Product
): number | null {
  const bounds = resolveProductSchemaWeightBoundsKg(product);
  if (!bounds) {
    return null;
  }
  return Math.round(bounds.minWeightKg * 10_000) ===
    Math.round(bounds.maxWeightKg * 10_000)
    ? bounds.maxWeightKg
    : null;
}
