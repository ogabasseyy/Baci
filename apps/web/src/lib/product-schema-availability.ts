import {
  type ProductInventoryLike,
  type ResolvedCatalogAvailability,
  resolveCatalogProductAvailability,
} from '@baci/shared/lib';

type SchemaAvailabilityUri = ResolvedCatalogAvailability['schemaAvailability'];

export function getProductSchemaAvailability(
  product: ProductInventoryLike
): SchemaAvailabilityUri {
  return resolveCatalogProductAvailability(product).schemaAvailability;
}
