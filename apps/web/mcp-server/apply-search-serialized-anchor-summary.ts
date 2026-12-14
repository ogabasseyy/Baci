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
 *   non-variant products (`p.status = 'active' AND p.has_variants IS NOT TRUE`),
 *   then filters its output with
 *   `WHERE resolved.effective_policy IN ('serialized_strict', 'serialized_then_unlimited')`.
 * - Because `'off'` outcomes are filtered out, absence from the RPC result is
 *   ambiguous for non-serialized parents (both no-anchor `'off'` and explicit
 *   anchor `'off'` omit the row), whereas a stored serialized parent
 *   (`'serialized_strict'` / `'serialized_then_unlimited'`) without an anchor
 *   `'off'` override is guaranteed to match the `WHERE` filter and be returned.
 * - Therefore, when the RPC succeeds for an `active` non-variant product that
 *   stores a serialized parent policy and omits its `product_id`, an anchor row
 *   explicitly overrode `inventory_tracking_policy = 'off'`, so setting
 *   `effective_policy: 'off'` matches PDP core anchor resolution.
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
