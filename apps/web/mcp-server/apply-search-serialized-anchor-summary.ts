import { SERIALIZED_THEN_UNLIMITED_STOCK_QUANTITY } from '../src/lib/hydrate-public-products';
import type { PublicSerializedVariantSummary } from '../src/lib/public-serialized-variant-summary';
import type { McpSearchProductRow } from './search-products-query-helpers';

function hasStoredSerializedPolicy(policy: string | null | undefined): boolean {
  return (
    policy === 'serialized_strict' || policy === 'serialized_then_unlimited'
  );
}

/**
 * Propagates anchor-resolved serialized inventory policies and available units
 * onto simple MCP search product rows so downstream `getMcpProductStockSummary`
 * and `basePurchasable` evaluate the anchor's effective policy rather than a
 * stale parent `inventory_tracking_policy`.
 */
export function applySearchSerializedAnchorSummaries(
  products: readonly McpSearchProductRow[],
  serializedSummaries: ReadonlyMap<string, PublicSerializedVariantSummary>,
  serializedLookupFailedIds: ReadonlySet<string>
): McpSearchProductRow[] {
  return products.map((product) => {
    if (product.has_variants === true) {
      return product;
    }

    const summary = serializedSummaries.get(product.id);
    if (!summary) {
      if (
        !serializedLookupFailedIds.has(product.id) &&
        hasStoredSerializedPolicy(product.inventory_tracking_policy)
      ) {
        return {
          ...product,
          effective_policy: 'off',
        };
      }
      return product;
    }

    const resolvedUnits =
      summary.inventoryTrackingPolicy === 'serialized_then_unlimited' &&
      summary.publicAvailableUnits === 0
        ? SERIALIZED_THEN_UNLIMITED_STOCK_QUANTITY
        : summary.publicAvailableUnits;

    return {
      ...product,
      effective_policy: summary.inventoryTrackingPolicy,
      available_units: summary.publicAvailableUnits,
      stock_quantity: resolvedUnits,
      manage_stock:
        summary.inventoryTrackingPolicy === 'serialized_strict'
          ? true
          : summary.inventoryTrackingPolicy === 'serialized_then_unlimited' &&
              product.manage_stock !== false
            ? false
            : product.manage_stock,
    };
  });
}
