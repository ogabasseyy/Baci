import { SERIALIZED_THEN_UNLIMITED_STOCK_QUANTITY } from '../src/lib/hydrate-public-products';
import type { PublicSerializedVariantSummary } from '../src/lib/public-serialized-variant-summary';
import type { McpSearchProductRow } from './search-products-query-helpers';

function hasStoredSerializedPolicy(policy: string | null | undefined): boolean {
  return (
    policy === 'serialized_strict' || policy === 'serialized_then_unlimited'
  );
}

function isActiveSearchProductRow(status: unknown): boolean {
  if (status === undefined || status === null) {
    return true;
  }
  return typeof status === 'string' && status.trim().toLowerCase() === 'active';
}

/**
 * Propagates anchor-resolved serialized inventory policies and available units
 * onto simple MCP search product rows.
 *
 * SQL invariant (`public.get_mcp_search_serialized_anchor_policies` in
 * `20261001140000_bounded_mcp_search_options.sql`):
 * - The RPC `LEFT JOIN`s `anchors` (`is_inventory_anchor = true`) onto active
 *   non-variant products (`p.status = 'active' AND p.has_variants IS NOT TRUE`).
 * - When NO anchor row exists in `product_variants`, `COALESCE(anchor.policy, 'inherit')`
 *   falls back to `product_row.inventory_tracking_policy` and the RPC DOES
 *   return `(product_id, product.inventory_tracking_policy, 0)`.
 * - Therefore, when the RPC succeeds for an `active` non-variant product and
 *   omits its `product_id`, an anchor row explicitly overrode
 *   `inventory_tracking_policy = 'off'`, so clearing `effective_policy: 'off'`
 *   matches both the SQL RPC and PDP core anchor resolution.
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
        isActiveSearchProductRow(
          (product as { status?: unknown }).status
        ) &&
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
