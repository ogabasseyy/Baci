import {
  type ProductInventoryLike,
  type ResolvedCatalogAvailability,
  resolveCatalogVariantAvailability,
  type VariantInventoryLike,
} from '@baci/shared/lib';

type SchemaAvailabilityUri = ResolvedCatalogAvailability['schemaAvailability'];

export function getVariantSchemaAvailability(
  product: ProductInventoryLike,
  variant: VariantInventoryLike
): SchemaAvailabilityUri {
  return resolveCatalogVariantAvailability(product, variant, {
    missingVariantStockPolicy: 'zero',
  }).schemaAvailability;
}
