import type {
  CatalogAvailabilityOptions,
  ResolvedCatalogAvailability,
} from './product-inventory-types';

const SCHEMA_IN_STOCK = 'https://schema.org/InStock';
const SCHEMA_OUT_OF_STOCK = 'https://schema.org/OutOfStock';

export function toFiniteInteger(
  value: number | string | null | undefined
): number | null {
  if (typeof value === 'number') {
    return Number.isFinite(value) ? Math.trunc(value) : null;
  }

  if (typeof value === 'string' && value.trim().length > 0) {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? Math.trunc(parsed) : null;
  }

  return null;
}

export function toOptionalNonNegativeInteger(
  value: number | string | null | undefined
): number | null {
  const parsed = toFiniteInteger(value);
  return parsed === null ? null : Math.max(0, parsed);
}

/**
 * Computes effective scalar stock across canonical `stock_quantity` and legacy
 * `stock`. Because `products.stock_quantity` was added as `DEFAULT 0 NOT NULL`
 * on rows populated in `products.stock` (enforced by `product-stock.test.ts`),
 * `stock_quantity === 0` falls back to positive `stock` when both columns are
 * projected; live PostgREST/RPC queries that project `stock_quantity` alone
 * leave `stock` undefined (`0`), so an explicit `stock_quantity = 0` resolves `0`.
 */
export function computeLegacyCompatibleScalarStock(item: {
  stock?: number | string | null;
  stock_quantity?: number | string | null;
}): number {
  const stockQuantity = Math.max(0, toFiniteInteger(item.stock_quantity) ?? 0);
  const legacyStock = Math.max(0, toFiniteInteger(item.stock) ?? 0);

  if (item.stock_quantity == null) {
    return legacyStock;
  }

  if (stockQuantity === 0 && legacyStock > 0) {
    return legacyStock;
  }

  return stockQuantity;
}

export function isInactiveProductStatus(
  status: string | null | undefined
): boolean {
  if (typeof status !== 'string') return false;
  const normalized = status.trim().toLowerCase();
  return normalized.length > 0 && normalized !== 'active';
}

export function resolveEffectiveTrackingPolicy(
  primaryPolicy?: string | null,
  fallbackPolicy?: string | null
): string | null {
  const candidate = primaryPolicy?.trim().toLowerCase();
  if (candidate && candidate !== 'inherit') {
    return candidate;
  }
  const fallback = fallbackPolicy?.trim().toLowerCase();
  return fallback && fallback !== 'inherit' ? fallback : null;
}

export function isManagedFlag(
  manageStock: boolean | null | undefined,
  options?: CatalogAvailabilityOptions
): boolean {
  if (manageStock === true) return true;
  if (manageStock === false) return false;
  if (manageStock === null && options?.nullManageStockPolicy === 'managed') {
    return true;
  }
  return false;
}

export function buildInactiveAvailability(
  onHandQuantity: number
): ResolvedCatalogAvailability {
  return {
    mode: 'inactive',
    availability: 'out_of_stock',
    schemaAvailability: SCHEMA_OUT_OF_STOCK,
    inventoryPolicy: 'tracked',
    isPurchasable: false,
    manageStock: true,
    tracksOnHand: false,
    sellWhenOutOfStock: false,
    onHandQuantity,
    publicQuantity: 0,
    stock: 0,
    stockQuantity: 0,
  };
}

export function buildTrackedUnlimitedAvailability(
  onHandQuantity: number,
  infiniteStockField: boolean
): ResolvedCatalogAvailability {
  return {
    mode: 'tracked_unlimited',
    availability: 'in_stock',
    schemaAvailability: SCHEMA_IN_STOCK,
    inventoryPolicy: 'untracked',
    isPurchasable: true,
    manageStock: false,
    tracksOnHand: true,
    sellWhenOutOfStock: true,
    onHandQuantity,
    publicQuantity: null,
    stock: infiniteStockField ? Number.POSITIVE_INFINITY : onHandQuantity,
    stockQuantity: Number.POSITIVE_INFINITY,
  };
}

export function buildUnmanagedAvailability(
  onHandQuantity: number
): ResolvedCatalogAvailability {
  return {
    mode: 'unmanaged',
    availability: 'in_stock',
    schemaAvailability: SCHEMA_IN_STOCK,
    inventoryPolicy: 'untracked',
    isPurchasable: true,
    manageStock: false,
    tracksOnHand: false,
    sellWhenOutOfStock: true,
    onHandQuantity,
    publicQuantity: null,
    stock: onHandQuantity,
    stockQuantity: Number.POSITIVE_INFINITY,
  };
}

export function buildTrackedStrictAvailability(
  units: number,
  isPurchasableOverride?: boolean
): ResolvedCatalogAvailability {
  const isPurchasable = isPurchasableOverride ?? units > 0;
  return {
    mode: 'tracked_strict',
    availability: isPurchasable ? 'in_stock' : 'out_of_stock',
    schemaAvailability: isPurchasable ? SCHEMA_IN_STOCK : SCHEMA_OUT_OF_STOCK,
    inventoryPolicy: 'tracked',
    isPurchasable,
    manageStock: true,
    tracksOnHand: true,
    sellWhenOutOfStock: false,
    onHandQuantity: units,
    publicQuantity: isPurchasable ? units : 0,
    stock: units,
    stockQuantity: units,
  };
}

/**
 * Preserves SQL-projected `is_purchasable: true` on tracked variants whose
 * exact unit count was omitted from a lightweight projection, without
 * fabricating a public display count (`publicQuantity: null`) or opening an
 * infinite cart cap (`stockQuantity: 1`, `sellWhenOutOfStock: false`).
 */
export function buildProjectedPurchasableTrackedAvailability(): ResolvedCatalogAvailability {
  return {
    mode: 'tracked_strict',
    availability: 'in_stock',
    schemaAvailability: SCHEMA_IN_STOCK,
    inventoryPolicy: 'tracked',
    isPurchasable: true,
    manageStock: true,
    tracksOnHand: true,
    sellWhenOutOfStock: false,
    onHandQuantity: 0,
    publicQuantity: null,
    stock: 1,
    stockQuantity: 1,
  };
}
