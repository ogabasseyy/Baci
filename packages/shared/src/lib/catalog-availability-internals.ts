import type {
  CatalogAvailabilityOptions,
  ResolvedCatalogAvailability,
} from './product-inventory-types';
import { UNBOUNDED_CATALOG_STOCK_QUANTITY } from './unbounded-catalog-stock-quantity';

const SCHEMA_IN_STOCK = 'https://schema.org/InStock';
const SCHEMA_OUT_OF_STOCK = 'https://schema.org/OutOfStock';

function toFiniteInteger(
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

function toOptionalNonNegativeInteger(
  value: number | string | null | undefined
): number | null {
  const parsed = toFiniteInteger(value);
  return parsed === null ? null : Math.max(0, parsed);
}

/**
 * Computes effective scalar stock across canonical `stock_quantity` and legacy
 * `stock`.
 *
 * Intentional dual-column contract (pinned across `product-stock.test.ts`,
 * `seo-utils.test.ts`, `feed-stock.ts`, `storefront-agent-availability.ts`,
 * `resolve-public-product-option.ts`, and SQL `effective_stock` in
 * `20260418000000_baseline.sql:2820-2822`):
 * - `products.stock_quantity` was added as `DEFAULT 0 NOT NULL` on merchants
 *   whose inventory lived in `products.stock`. When BOTH columns are projected,
 *   `stock_quantity === 0` intentionally falls back to positive `stock` so
 *   PDP, JSON-LD, feeds, and admin buckets agree until `products.stock` is
 *   retired in a dedicated schema migration.
 * - Callers that project `stock_quantity` alone (e.g. MCP search and variant
 *   tables) leave `stock` undefined, so `stock_quantity = 0` resolves to `0`.
 */
function computeLegacyCompatibleScalarStock(item: {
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

function isInactiveProductStatus(status: string | null | undefined): boolean {
  if (typeof status !== 'string') return false;
  const normalized = status.trim().toLowerCase();
  return normalized.length > 0 && normalized !== 'active';
}

function resolveEffectiveTrackingPolicy(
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

function isManagedFlag(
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

function buildInactiveAvailability(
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

function buildTrackedUnlimitedAvailability(
  onHandQuantity: number,
  useUnboundedStockField: boolean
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
    stock: useUnboundedStockField
      ? UNBOUNDED_CATALOG_STOCK_QUANTITY
      : onHandQuantity,
    stockQuantity: UNBOUNDED_CATALOG_STOCK_QUANTITY,
  };
}

function buildUnmanagedAvailability(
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
    stockQuantity: UNBOUNDED_CATALOG_STOCK_QUANTITY,
  };
}

function buildTrackedStrictAvailability(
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
function buildProjectedPurchasableTrackedAvailability(): ResolvedCatalogAvailability {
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

export const catalogAvailabilityInternals = {
  buildInactiveAvailability,
  buildProjectedPurchasableTrackedAvailability,
  buildTrackedStrictAvailability,
  buildTrackedUnlimitedAvailability,
  buildUnmanagedAvailability,
  computeLegacyCompatibleScalarStock,
  isInactiveProductStatus,
  isManagedFlag,
  resolveEffectiveTrackingPolicy,
  toFiniteInteger,
  toOptionalNonNegativeInteger,
};
