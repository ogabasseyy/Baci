import { SERIALIZED_THEN_UNLIMITED_STOCK_QUANTITY } from '../src/lib/hydrate-public-products';
import type { PublicSerializedVariantSummary } from '../src/lib/public-serialized-variant-summary';
import type { McpSearchProductRow } from './search-products-query-helpers';

function hasStoredSerializedPolicy(policy: string | null | undefined): boolean {
  return (
    policy === 'serialized_strict' || policy === 'serialized_then_unlimited'
  );
}

function hasVerifiedActiveStatus(
  product: McpSearchProductRow,
  browseActivePublishedIds?: ReadonlySet<string>
): boolean {
  if (typeof product.status === 'string') {
    return product.status.trim().toLowerCase() === 'active';
  }
  return (
    product.status == null &&
    browseActivePublishedIds?.has(product.id) === true
  );
}

/**
 * Propagates anchor-resolved serialized inventory policies and available units
 * onto simple MCP search product rows.
 *
 * SQL invariant (`public.get_mcp_search_serialized_anchor_policies` in
 * `20261001140000_bounded_mcp_search_options.sql`):
 * - The RPC `LEFT JOIN`s `anchors` (`is_inventory_anchor = true`) onto active
 *   non-variant products (`p.status = 'active' AND p.has_variants IS NOT TRUE`)
 *   belonging to published or platform-admin merchants, then filters its output
 *   with `WHERE resolved.effective_policy IN ('serialized_strict', 'serialized_then_unlimited')`.
 * - Because `'off'` outcomes are filtered out, absence from the RPC result is
 *   ambiguous unless BOTH `product.status` was explicitly projected as `'active'`
 *   AND the caller verified published/platform-admin merchant scope.
 * - Only when both provenance checks pass on a stored serialized parent
 *   (`'serialized_strict'` / `'serialized_then_unlimited'`) does RPC absence
 *   prove an explicit anchor `'off'` override (`effective_policy: 'off'`).
 */
export function applySearchSerializedAnchorSummaries(
  products: readonly McpSearchProductRow[],
  serializedSummaries: ReadonlyMap<string, PublicSerializedVariantSummary>,
  serializedLookupFailedIds: ReadonlySet<string>,
  options?: {
    browseActivePublishedIds?: ReadonlySet<string>;
    verifiedPublishedMerchant?: boolean;
  }
): McpSearchProductRow[] {
  const verifiedPublishedMerchant =
    options?.verifiedPublishedMerchant === true;

  return products.map((product) => {
    if (product.has_variants === true) {
      return product;
    }

    const summary = serializedSummaries.get(product.id);
    if (!summary) {
      if (
        verifiedPublishedMerchant &&
        !serializedLookupFailedIds.has(product.id) &&
        hasVerifiedActiveStatus(product, options?.browseActivePublishedIds) &&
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
