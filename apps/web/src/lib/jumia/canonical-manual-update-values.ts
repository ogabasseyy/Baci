import { getEffectiveStock } from '@/lib/product-stock';

type CanonicalUpdateSource =
  | {
      operation: 'price';
      product: { price: unknown };
      variant: { priceOverride: unknown } | null;
    }
  | {
      operation: 'stock';
      product: {
        manageStock: unknown;
        inventoryTrackingPolicy: unknown;
        stock: unknown;
        stockQuantity: unknown;
      };
      variant: {
        inventoryTrackingPolicy: unknown;
        stockQuantity: unknown;
      } | null;
    };

// These are Baci's source column limits, not Jumia's provider limits.
const MAX_CANONICAL_PRICE = 99_999_999.99; // numeric(10,2)
const MAX_CANONICAL_STOCK = 2_147_483_647; // integer

function isCanonicalPrice(value: unknown): value is number {
  // Compare to the nearest two-decimal number without rounding the output.
  // Multiplying a valid number like 19.99 by 100 need not yield an integer.
  return (
    typeof value === 'number' &&
    value > 0 &&
    value <= MAX_CANONICAL_PRICE &&
    Math.round(value * 100) / 100 === value
  );
}

function isCanonicalStock(value: unknown): value is number {
  return (
    typeof value === 'number' &&
    Number.isInteger(value) &&
    value >= 0 &&
    value <= MAX_CANONICAL_STOCK
  );
}

/**
 * Resolves only the requested value from an already selected canonical Baci
 * product/variant. A valid value does not attest to identity, provider scope,
 * or dispatch eligibility. Null means the value cannot be sent.
 */
export function resolveCanonicalManualUpdateValue(
  source: CanonicalUpdateSource
): number | null {
  if (source.operation === 'price') {
    const override = source.variant?.priceOverride;
    const price =
      source.variant === null || override === null
        ? source.product.price
        : override;
    return isCanonicalPrice(price) ? price : null;
  }

  const { product, variant } = source;
  if (
    product.manageStock !== true ||
    product.inventoryTrackingPolicy !== 'off'
  ) {
    return null;
  }

  if (variant !== null) {
    const { inventoryTrackingPolicy, stockQuantity } = variant;
    return (inventoryTrackingPolicy === 'off' ||
      inventoryTrackingPolicy === 'inherit') &&
      isCanonicalStock(stockQuantity)
      ? stockQuantity
      : null;
  }

  const { stock, stockQuantity } = product;
  // The shared helper coerces malformed values to zero; validate raw fields
  // before applying its canonical legacy-stock fallback.
  if (
    (stock === null && stockQuantity === null) ||
    (stock !== null && !isCanonicalStock(stock)) ||
    (stockQuantity !== null && !isCanonicalStock(stockQuantity))
  ) {
    return null;
  }
  return getEffectiveStock({ stock, stock_quantity: stockQuantity });
}
