import { catalogAvailabilityInternals } from './catalog-availability-internals';
import type {
  ProductInventoryLike,
  ProductStockBucket,
} from './product-inventory-types';
import { resolveCatalogProductAvailability } from './resolve-catalog-product-availability';

const { toFiniteInteger } = catalogAvailabilityInternals;

export type {
  CatalogAvailabilityMode,
  CatalogAvailabilityOptions,
  InventoryTrackingPolicy,
  ProductInventoryLike,
  ProductStockBucket,
  ResolvedCatalogAvailability,
  VariantInventoryLike,
} from './product-inventory-types';
export { resolveCatalogProductAvailability } from './resolve-catalog-product-availability';
export { resolveCatalogVariantAvailability } from './resolve-catalog-variant-availability';
export { UNBOUNDED_CATALOG_STOCK_QUANTITY } from './unbounded-catalog-stock-quantity';

const DEFAULT_LOW_STOCK_THRESHOLD = 5;

export function toNonNegativeInteger(
  value: number | string | null | undefined
): number {
  return Math.max(0, toFiniteInteger(value) ?? 0);
}

export function getEffectiveProductStock(
  product: Pick<ProductInventoryLike, 'stock' | 'stock_quantity'>
): number {
  const stockQuantity = toNonNegativeInteger(product.stock_quantity);
  const legacyStock = toNonNegativeInteger(product.stock);

  if (product.stock_quantity == null) {
    return legacyStock;
  }

  if (stockQuantity === 0 && legacyStock > 0) {
    return legacyStock;
  }

  return stockQuantity;
}

export function getProductLowStockThreshold(
  product: Pick<ProductInventoryLike, 'low_stock_threshold'>
): number {
  const threshold = toFiniteInteger(product.low_stock_threshold);
  if (threshold == null) {
    return DEFAULT_LOW_STOCK_THRESHOLD;
  }
  return Math.max(0, threshold);
}

/**
 * Classifies physical inventory buckets (`in_stock`, `low_stock`, `out_of_stock`,
 * `unmanaged`) independently of publication `status` so merchant admin views
 * (`ProductItem.tsx`, draft stock filters) reflect physical shelf stock accurately.
 * Public storefront/feed/schema callers should use `resolveCatalogProductAvailability`.
 */
export function getProductStockBucket(
  product: ProductInventoryLike
): ProductStockBucket {
  const resolved = resolveCatalogProductAvailability({
    ...product,
    status: 'active',
  });

  if (!resolved.tracksOnHand) {
    return 'unmanaged';
  }

  if (!resolved.isPurchasable || resolved.onHandQuantity <= 0) {
    return 'out_of_stock';
  }

  if (resolved.onHandQuantity <= getProductLowStockThreshold(product)) {
    return 'low_stock';
  }

  return 'in_stock';
}

export function normalizeProductInventory<T extends ProductInventoryLike>(
  product: T
): T & { stock: number; stock_quantity: number } {
  const stock = getEffectiveProductStock(product);

  return {
    ...product,
    stock,
    stock_quantity: stock,
  };
}
