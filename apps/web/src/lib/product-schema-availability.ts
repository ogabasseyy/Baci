import {
  type ProductInventoryLike,
  type ResolvedCatalogAvailability,
  resolveCatalogProductAvailability,
  resolveCatalogVariantAvailability,
  resolveOfferAllocatableStock,
  type VariantInventoryLike,
} from '@baci/shared/lib';

type SchemaAvailabilityUri = ResolvedCatalogAvailability['schemaAvailability'];

export function getProductSchemaAvailability(
  product: ProductInventoryLike
): SchemaAvailabilityUri {
  return resolveCatalogProductAvailability(product).schemaAvailability;
}

export function getVariantSchemaAvailability(
  product: ProductInventoryLike,
  variant: VariantInventoryLike
): SchemaAvailabilityUri {
  return resolveCatalogVariantAvailability(product, variant, {
    missingVariantStockPolicy: 'zero',
  }).schemaAvailability;
}

/**
 * Resolves schema.org Offer availability for condition offers (`product.offers`).
 * Mirrors `resolvePublicProductOption` and `getFeedConditionOfferStockCount`:
 * finite offer scalars bind even under `serialized_then_unlimited`, `continue`,
 * or unmanaged parents, while omitted offer scalars inherit parent availability.
 */
export function getConditionOfferSchemaAvailability(
  product: ProductInventoryLike,
  offer: { stock_quantity?: number | null }
): SchemaAvailabilityUri {
  const baseAvailability = resolveCatalogProductAvailability(product);
  if (baseAvailability.mode === 'inactive') {
    return 'https://schema.org/OutOfStock';
  }

  const hasExplicitOfferScalar =
    offer.stock_quantity !== null && offer.stock_quantity !== undefined;
  if (!hasExplicitOfferScalar && baseAvailability.sellWhenOutOfStock) {
    return 'https://schema.org/InStock';
  }

  const explicitAvailableUnits =
    typeof product.available_units === 'number' &&
    Number.isFinite(product.available_units)
      ? Math.max(0, Math.trunc(product.available_units))
      : null;

  const allocatable = resolveOfferAllocatableStock(offer.stock_quantity, {
    effective_policy: product.effective_policy,
    inventory_tracking_policy: product.inventory_tracking_policy,
    availableUnits: explicitAvailableUnits ?? baseAvailability.onHandQuantity,
    parentStock: baseAvailability.onHandQuantity,
  });

  if (allocatable === null) {
    return baseAvailability.isPurchasable
      ? 'https://schema.org/InStock'
      : 'https://schema.org/OutOfStock';
  }

  return allocatable > 0
    ? 'https://schema.org/InStock'
    : 'https://schema.org/OutOfStock';
}
