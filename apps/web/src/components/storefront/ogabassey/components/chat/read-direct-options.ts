import { catalogVariantColor } from '@/lib/catalog-variant-color';
import { isRecord } from '@/lib/chatwoot/product-card-is-record';
import { isProductStockManaged } from '@/lib/chatwoot/product-card-is-stock-managed';
import { numericStock } from '@/lib/chatwoot/product-card-numeric-stock';
import { projectChatwootProductCard } from '@/lib/chatwoot/product-card-projection';
import { readStorefrontPdpCoreSnapshot } from '@/lib/storefront-pdp-core-snapshot';
import { createClient } from '@/lib/supabase/client';
import { chatwootProductCardSchema } from '@/schemas/chatwoot-product-card';
import type { Option } from './direct-option';

export type DirectOption = Option & {
  stock: number;
  managed: boolean;
  unverified?: boolean;
  mediaIncomplete?: boolean;
};

/** Reuse the storefront's public product snapshot. No inbox, bot key or chat session is required. */
export async function readDirectOptions(
  id: string,
  slug: string,
  merchantId: string,
  currency: string
): Promise<DirectOption[]> {
  const snapshot = await readStorefrontPdpCoreSnapshot(createClient(), {
    merchantId,
    productSlug: slug,
  });
  if (snapshot.status === 'not_found') return [];
  if (snapshot.status !== 'found' || snapshot.value.kind !== 'product')
    throw new Error('Cannot verify product options');
  const { product, mediaIncomplete } = snapshot.value;
  if (
    product.id !== id ||
    product.variant_model !== 'sku_matrix' ||
    !Array.isArray(product.product_variants) ||
    Number(product.minimum_order_quantity ?? 1) > 1
  )
    throw new Error('Cannot verify product options');
  const projection = projectChatwootProductCard({
    merchantId,
    currency,
    product,
    requestedSlug: slug,
  });
  if (!projection.ok) throw new Error('Cannot verify product options');
  const parsed = chatwootProductCardSchema.safeParse(projection.product);
  if (!parsed.success) throw new Error('Cannot verify product options');
  const rows = new Map<string, Record<string, unknown>>();
  for (const row of product.product_variants) {
    if (!isRecord(row) || typeof row.id !== 'string' || rows.has(row.id))
      throw new Error('Cannot verify product options');
    rows.set(row.id, row);
  }
  const options = parsed.data.variants.map((v): DirectOption => {
    const row = rows.get(v.id);
    if (!row) throw new Error('Cannot verify variant');
    const policy =
      row.effective_policy ??
      row.inventory_tracking_policy ??
      product.effective_policy ??
      product.inventory_tracking_policy;
    const managed = isProductStockManaged({
      ...product,
      effective_policy: policy,
    });
    // A product photo can describe storage or condition, never an unverified colour.
    const image =
      v.image ??
      (catalogVariantColor(v.attributes) === undefined
        ? parsed.data.image
        : undefined);
    const scalar = numericStock(row.stock_quantity);
    const quantity =
      policy === 'serialized_strict'
        ? (numericStock(row.available_units) ?? scalar)
        : scalar;
    // Parent stock can belong entirely to another colour or capacity.
    if (
      managed &&
      quantity === null &&
      typeof row.is_purchasable !== 'boolean' &&
      (policy === 'serialized_strict' || typeof row.in_stock !== 'boolean')
    )
      return {
        ...v,
        managed,
        stock: 0,
        image,
        unverified: true,
        availability: 'out_of_stock',
      };
    // A boolean stock flag confirms one selectable unit, never a larger quantity.
    const stock =
      v.availability === 'in_stock'
        ? Math.max(1, Math.trunc(quantity ?? 1))
        : 0;
    return {
      ...v,
      image,
      managed,
      stock,
      mediaIncomplete: Boolean(
        mediaIncomplete &&
          !image &&
          catalogVariantColor(v.attributes) !== undefined
      ),
    };
  });
  if (!options.length) throw new Error('Cannot verify product options');
  return options;
}
