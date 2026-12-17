import { resolveCanonicalManualUpdateValue } from './canonical-manual-update-values';
import type {
  CanonicalVariant,
  JumiaCanonicalPreflightInput,
} from './prepare-product-feed-types';

type CanonicalManualUpdateSourceInput = {
  operation: 'price' | 'stock';
  original: {
    merchantId: string;
    sourceProductId: string;
    sourceVariantId: string | null;
    sellerSku: string;
  };
  expectedSourceVersion: string;
  current: {
    sourceVersion: string;
    source: Pick<
      JumiaCanonicalPreflightInput['source'],
      'contractVersion' | 'product'
    > & { variants: readonly CanonicalVariant[] };
  } | null;
};

function hasText(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}

/**
 * Resolves one value from a live R1 product projection scoped to its merchant
 * and product. The original IDs identify the created listing's source. The
 * expected version belongs to the current update preparation, not creation.
 *
 * A value (including zero) does not authorize dispatch. The caller still needs
 * authoritative per-listing creation settlement, a fresh exact listing and
 * destination match (environment, shop, business client, country), and a
 * recheck of the original IDs and prepared version at the locked claim.
 *
 * Price needs proof of preserving global and other-client prices. Stock needs
 * independent proof of target-only impact because its wire shape has no
 * business-client selector. Keep each operation disabled until its own scope
 * and exact completion/readback are established.
 */
export function resolveCanonicalManualUpdateSourceValue(
  input: CanonicalManualUpdateSourceInput
): number | null {
  const { operation, original, expectedSourceVersion, current } = input;
  if (
    (operation !== 'price' && operation !== 'stock') ||
    !hasText(expectedSourceVersion) ||
    current?.sourceVersion !== expectedSourceVersion ||
    current.source?.contractVersion !== 1 ||
    !hasText(original.merchantId) ||
    !hasText(original.sourceProductId) ||
    !hasText(original.sellerSku) ||
    (original.sourceVariantId !== null && !hasText(original.sourceVariantId))
  ) {
    return null;
  }

  const { product, variants } = current.source;
  if (
    product?.merchantId !== original.merchantId ||
    product.id !== original.sourceProductId ||
    product.status !== 'active' ||
    typeof product.hasVariants !== 'boolean' ||
    !Array.isArray(variants) ||
    (product.hasVariants && variants.length === 0)
  ) {
    return null;
  }

  const variantIds = new Set<string>();
  const sellableSkus = new Set<string>();
  let anchorId: string | null = null;
  let variant: CanonicalVariant | null = null;
  for (const candidate of variants) {
    if (
      !hasText(candidate?.id) ||
      variantIds.has(candidate.id) ||
      typeof candidate.isInventoryAnchor !== 'boolean'
    ) {
      return null;
    }
    variantIds.add(candidate.id);

    if (candidate.isInventoryAnchor) {
      if (anchorId !== null) return null;
      anchorId = candidate.id;
      continue;
    }
    if (
      !product.hasVariants ||
      !hasText(candidate.sku) ||
      sellableSkus.has(candidate.sku)
    ) {
      return null;
    }
    sellableSkus.add(candidate.sku);
    if (candidate.id === original.sourceVariantId) variant = candidate;
  }
  if (anchorId !== product.inventoryAnchorVariantId) return null;

  if (original.sourceVariantId === null) {
    // R1 uses the product only when there are no sellable variants; an
    // inventory anchor alone is not a listing source.
    if (sellableSkus.size !== 0 || product.sku !== original.sellerSku)
      return null;
  } else if (variant?.sku !== original.sellerSku) {
    return null;
  }

  return resolveCanonicalManualUpdateValue({ operation, product, variant });
}
