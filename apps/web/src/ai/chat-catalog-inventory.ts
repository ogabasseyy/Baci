import type { SupabaseClient } from '@supabase/supabase-js';
import { resolveSerializedAnchorStock } from '@/lib/serialized-anchor-stock';
import { createChatProductResult } from './chat-product-result';

type Row = Parameters<typeof createChatProductResult>[0];
export function hasVariantInventory(
  row: Pick<Row, 'has_variants' | 'variant_model'>
) {
  return row.has_variants || row.variant_model === 'sku_matrix';
}

// Baci's public products schema has no minimum_order_quantity column.
// Its cart defaults to one. Preserve explicit minima from connectors that
// provide them, without claiming the merchant guarantees single-unit sales.
// All public chat readers use the same merchant-scoped availability.
// Variant parents do not own the inventory of individual SKUs.
export async function readChatCatalogInventory(
  supabase: Pick<SupabaseClient, 'rpc'>,
  merchantId: string,
  rows: Row[]
) {
  const variantIdSet = new Set(
    rows.filter(hasVariantInventory).map((row) => row.id)
  );
  const simpleIds = rows
    .filter((product) => !variantIdSet.has(product.id))
    .map((product) => product.id);
  const anchorBatches = [];
  for (let index = 0; index < simpleIds.length; index += 100) {
    anchorBatches.push(simpleIds.slice(index, index + 100));
  }
  const anchorResults = await Promise.all(
    anchorBatches.map((productIds) =>
      resolveSerializedAnchorStock({ supabase, merchantId, productIds })
    )
  );
  if (anchorResults.some((result) => result.failed))
    throw new Error('Catalog availability unavailable');
  const anchors = new Map(
    anchorResults.flatMap((result) => [...result.projections])
  );
  return rows.map((row) => {
    if (variantIdSet.has(row.id)) return createChatProductResult(row);
    const anchor = anchors.get(row.id.toLowerCase());
    // Cart-link transfer and order creation enforce stock_quantity. A missing
    // or zero scalar must not make a managed product look purchasable.
    const stock = anchor?.stockQuantity ?? row.stock_quantity ?? 0;
    return createChatProductResult({
      ...row,
      manage_stock: anchor?.manageStock ?? row.manage_stock,
      stock,
      stock_quantity: stock,
    });
  });
}
