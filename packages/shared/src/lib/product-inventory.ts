export type InventoryTrackingPolicy =
  | 'off'
  | 'inherit'
  | 'standard'
  | 'continue'
  | 'deny'
  | 'serialized_then_unlimited'
  | 'serialized_strict';

export interface ProductInventoryLike {
  status?: string | null;
  stock?: number | string | null;
  stock_quantity?: number | string | null;
  manage_stock?: boolean | null;
  low_stock_threshold?: number | string | null;
  inventory_tracking_policy?: string | null;
  effective_policy?: string | null;
  available_units?: number | string | null;
}

export interface VariantInventoryLike {
  in_stock?: boolean | null;
  is_purchasable?: boolean;
  stock_quantity?: number | string | null;
  effective_policy?: string | null;
  inventory_tracking_policy?: string | null;
  available_units?: number | string | null;
}

export type ProductStockBucket =
  | 'in_stock'
  | 'low_stock'
  | 'out_of_stock'
  | 'unmanaged';

export type CatalogAvailabilityMode =
  | 'unmanaged'
  | 'tracked_unlimited'
  | 'tracked_strict'
  | 'inactive';

export interface CatalogAvailabilityOptions {
  /**
   * How legacy `manage_stock: null` should be interpreted:
   * - `'unmanaged'` (default): treats null/undefined as untracked/sellable so
   *   partial projections that omit `manage_stock` never falsely emit OutOfStock.
   * - `'managed'`: treats explicit `null` as managed stock while keeping
   *   `false` and `undefined` unmanaged (used by cart/variant guards).
   */
  nullManageStockPolicy?: 'unmanaged' | 'managed';
  /**
   * How a managed variant/offer with missing (`null`/`undefined`/`NaN`)
   * `stock_quantity` should resolve:
   * - `'inherit_parent'` (default): falls back to parent stock (cart/PDP parity).
   * - `'zero'`: treats missing option stock as `0` so per-SKU feeds and JSON-LD
   *   offers never duplicate parent stock onto uncounted option rows.
   */
  missingVariantStockPolicy?: 'inherit_parent' | 'zero';
}

export interface ResolvedCatalogAvailability {
  mode: CatalogAvailabilityMode;
  availability: 'in_stock' | 'out_of_stock';
  schemaAvailability:
    | 'https://schema.org/InStock'
    | 'https://schema.org/OutOfStock';
  inventoryPolicy: 'tracked' | 'untracked';
  isPurchasable: boolean;
  /** True only when finite unit counts restrict checkout/cart quantities. */
  manageStock: boolean;
  /** True when physical shelf/serialized counts are tracked in Admin. */
  tracksOnHand: boolean;
  /** True when the item remains sellable at 0 shelf units (partner/unmanaged). */
  sellWhenOutOfStock: boolean;
  /** Physical shelf or serialized units on hand for merchant internal tracking. */
  onHandQuantity: number;
  /** Publicly advertised finite count, or `null` when unbounded/always-fulfillable. */
  publicQuantity: number | null;
  /** Normalized stock value (`POSITIVE_INFINITY` for `serialized_then_unlimited`/`continue` variants). */
  stock: number;
  /** Effective quantity cap (`POSITIVE_INFINITY` when `sellWhenOutOfStock` is true). */
  stockQuantity: number;
}

const DEFAULT_LOW_STOCK_THRESHOLD = 5;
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
    stockQuantity: Number.POSITIVE_INFINITY,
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
 * Canonical single-source-of-truth resolver for product-level availability across
 * storefront UI, cart, mobile apps, JSON-LD, shopping feeds, and MCP/agent APIs.
 */
export function resolveCatalogProductAvailability(
  product: ProductInventoryLike,
  options?: CatalogAvailabilityOptions
): ResolvedCatalogAvailability {
  const effectiveStock = getEffectiveProductStock(product);
  const availableUnits = toOptionalNonNegativeInteger(product.available_units);
  const onHand = availableUnits ?? effectiveStock;

  if (isInactiveProductStatus(product.status)) {
    return buildInactiveAvailability(onHand);
  }

  const policy = resolveEffectiveTrackingPolicy(
    product.effective_policy,
    product.inventory_tracking_policy
  );

  if (policy === 'serialized_then_unlimited' || policy === 'continue') {
    return buildTrackedUnlimitedAvailability(onHand, false);
  }

  if (policy === 'serialized_strict' || policy === 'deny') {
    return buildTrackedStrictAvailability(onHand);
  }

  if (policy === 'standard') {
    return buildTrackedStrictAvailability(effectiveStock);
  }

  if (!isManagedFlag(product.manage_stock, options)) {
    return buildUnmanagedAvailability(effectiveStock);
  }

  return buildTrackedStrictAvailability(effectiveStock);
}

/**
 * Canonical single-source-of-truth resolver for variant/offer-level availability.
 */
export function resolveCatalogVariantAvailability(
  parent: ProductInventoryLike,
  variant: VariantInventoryLike,
  options?: CatalogAvailabilityOptions
): ResolvedCatalogAvailability {
  const parentStock = getEffectiveProductStock(parent);
  const fallbackParentStock =
    options?.missingVariantStockPolicy === 'zero' ? 0 : parentStock;
  const variantScalar = toOptionalNonNegativeInteger(variant.stock_quantity);
  const serializedUnits = toOptionalNonNegativeInteger(variant.available_units);
  const onHand = serializedUnits ?? variantScalar ?? fallbackParentStock;

  if (isInactiveProductStatus(parent.status)) {
    return buildInactiveAvailability(onHand);
  }

  if (typeof variant.is_purchasable === 'boolean') {
    if (!variant.is_purchasable) {
      return buildTrackedStrictAvailability(0, false);
    }
    const policy = resolveEffectiveTrackingPolicy(
      variant.effective_policy ?? variant.inventory_tracking_policy,
      parent.effective_policy ?? parent.inventory_tracking_policy
    );
    if (
      policy === 'serialized_then_unlimited' ||
      policy === 'continue' ||
      (!isManagedFlag(parent.manage_stock, options) &&
        policy !== 'serialized_strict' &&
        policy !== 'deny' &&
        policy !== 'standard')
    ) {
      return buildUnmanagedAvailability(onHand);
    }
    return buildTrackedStrictAvailability(Math.max(1, onHand), true);
  }

  const policy = resolveEffectiveTrackingPolicy(
    variant.effective_policy ?? variant.inventory_tracking_policy,
    parent.effective_policy ?? parent.inventory_tracking_policy
  );

  if (policy === 'serialized_then_unlimited' || policy === 'continue') {
    return buildTrackedUnlimitedAvailability(onHand, true);
  }

  if (policy === 'serialized_strict' || policy === 'deny') {
    const strictUnits = serializedUnits ?? variantScalar ?? 0;
    return buildTrackedStrictAvailability(strictUnits);
  }

  if (policy === 'standard') {
    const standardUnits = variantScalar ?? fallbackParentStock;
    return buildTrackedStrictAvailability(standardUnits);
  }

  if (!isManagedFlag(parent.manage_stock, options)) {
    return buildUnmanagedAvailability(parentStock);
  }

  if (variantScalar !== null) {
    return buildTrackedStrictAvailability(variantScalar);
  }

  if (typeof variant.in_stock === 'boolean') {
    const fallbackUnits = variant.in_stock
      ? Math.max(1, fallbackParentStock)
      : 0;
    return buildTrackedStrictAvailability(fallbackUnits, variant.in_stock);
  }

  if (options?.missingVariantStockPolicy === 'zero') {
    return buildTrackedStrictAvailability(0);
  }

  const hasParentQuantitySignal =
    parent.stock !== undefined || parent.stock_quantity !== undefined;
  if (!hasParentQuantitySignal) {
    return buildTrackedStrictAvailability(1, true);
  }

  return buildTrackedStrictAvailability(parentStock);
}

export function getProductStockBucket(
  product: ProductInventoryLike
): ProductStockBucket {
  const resolved = resolveCatalogProductAvailability(product);
  if (resolved.mode === 'inactive') {
    return 'out_of_stock';
  }

  if (resolved.sellWhenOutOfStock) {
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
