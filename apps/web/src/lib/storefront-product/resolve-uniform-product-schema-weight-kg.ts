import { productSchemaOfferShippingEligibility } from '@/lib/product-schema-offer-shipping-eligibility';
import type { Product } from '@/lib/products';
import { productWeightToKg } from '@/lib/shipping/product-weight-to-kg';

const INLINE_WEIGHT_PATTERN =
  /^\s*(\d+(?:\.\d+)?)\s*(kg|kgs|kilogram|kilograms|g|gram|grams|lb|lbs|pound|pounds|oz|ounce|ounces)\s*$/i;

const WEIGHT_VARYING_ATTRIBUTE_KEYS = new Set([
  'weight',
  'net_weight',
  'gross_weight',
  'parcel_weight',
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

function parseInlineWeightKg(raw: string): number | null {
  const match = INLINE_WEIGHT_PATTERN.exec(raw);
  if (!match) return null;
  return productWeightToKg(match[1], match[2]);
}

function resolveSingleVariantWeightKg(
  variant: VariantWeightCandidate,
  parentWeightKg: number | null
): { hasExplicitWeightSignal: boolean; weightKg: number | null } {
  if (variant.weight_kg !== undefined && variant.weight_kg !== null) {
    return {
      hasExplicitWeightSignal: true,
      weightKg: productWeightToKg(variant.weight_kg, 'kg'),
    };
  }
  if (variant.weight_value !== undefined && variant.weight_value !== null) {
    return {
      hasExplicitWeightSignal: true,
      weightKg: productWeightToKg(
        variant.weight_value,
        variant.weight_unit ?? 'kg'
      ),
    };
  }
  if (variant.weight !== undefined && variant.weight !== null) {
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

  return { hasExplicitWeightSignal: false, weightKg: parentWeightKg };
}

/**
 * Resolves a single uniform parcel weight in kilograms for product-level GIGL
 * schema shipping quotes. Returns `null` when the parent weight is unknown or
 * when variants carry differing/unknown weights or vary along pack/bundle axes,
 * preventing a single-weight quote from being claimed across heavier variants.
 */
export function resolveUniformProductSchemaWeightKg(
  product: Product
): number | null {
  const parentWeightKg = productWeightToKg(
    product.weight_value,
    product.weight_unit
  );
  // Checkout (`hydrateQuoteItemFromCatalog`) always quotes shipping from the
  // parent catalog weight, so benchmark shipping must either match that exact
  // parent weight across all variants or be omitted.
  if (parentWeightKg === null) {
    return null;
  }
  const allVariants = (product.variants ?? []) as VariantWeightCandidate[];
  if (allVariants.length === 0) {
    return productSchemaOfferShippingEligibility.isBaseProductOfferEligible(
      product
    )
      ? parentWeightKg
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

  const roundedParentWeight = Math.round(parentWeightKg * 10_000);
  const packSignatureValues = new Set<string>();

  for (const variant of relevantVariants) {
    for (const [rawKey, rawValue] of Object.entries(variant.attributes ?? {})) {
      const normalizedKey = rawKey
        .trim()
        .toLowerCase()
        .replace(/[\s-]+/g, '_');
      if (
        WEIGHT_VARYING_ATTRIBUTE_KEYS.has(normalizedKey) &&
        normalizedKey !== 'weight' &&
        normalizedKey !== 'net_weight' &&
        normalizedKey !== 'gross_weight' &&
        normalizedKey !== 'parcel_weight'
      ) {
        packSignatureValues.add(
          `${normalizedKey}:${rawValue.trim().toLowerCase()}`
        );
      }
    }

    const { weightKg } = resolveSingleVariantWeightKg(variant, parentWeightKg);
    if (
      weightKg === null ||
      Math.round(weightKg * 10_000) !== roundedParentWeight
    ) {
      return null;
    }
  }

  if (packSignatureValues.size > 1) {
    return null;
  }

  return parentWeightKg;
}
