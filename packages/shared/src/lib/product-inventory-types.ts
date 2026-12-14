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
  /** Normalized JSON-safe stock value (`UNBOUNDED_CATALOG_STOCK_QUANTITY` for `serialized_then_unlimited`/`continue` variants). */
  stock: number;
  /** Effective JSON-safe quantity cap (`UNBOUNDED_CATALOG_STOCK_QUANTITY` when `sellWhenOutOfStock` is true). */
  stockQuantity: number;
}
