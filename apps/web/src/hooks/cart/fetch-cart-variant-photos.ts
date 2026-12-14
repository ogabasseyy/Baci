import type { CartItemIdentity } from '@baci/shared/cart';
import { SHARED_CART_MAX_LINES } from '@baci/shared/cart';
export type VariantPhoto = {
  product_id: string;
  attributes: unknown;
  primary_image: unknown;
  images: unknown;
};
/**
 * One public request for at most 20 lines, filtered to selected IDs on the wire.
 * The existing RPC computes availability across each requested product before
 * PostgREST filters its output. Do not use this for arbitrary catalogue scans.
 */
export async function fetchCartVariantPhotos(items: CartItemIdentity[]) {
  if (items.length > SHARED_CART_MAX_LINES) return null;
  const ids = new Set<string>();
  const products = new Set<string>();
  for (const item of items) {
    if (!item.variantId) continue;
    ids.add(item.variantId.toLowerCase());
    products.add(item.productId.toLowerCase());
  }
  const photos = new Map<string, VariantPhoto>();
  if (!ids.size) return photos;
  try {
    const { createClient } = await import('@/lib/supabase/client');
    const { data, error } = await createClient()
      .rpc('get_storefront_product_variants', {
        p_product_ids: [...products],
      })
      .select('id,product_id,attributes,primary_image,images')
      .retry(false)
      .abortSignal(AbortSignal.timeout(4000))
      .in('id', [...ids]);
    if (error || !Array.isArray(data)) return null;
    for (const row of data) photos.set(row.id.toLowerCase(), row);
    return photos;
  } catch {
    // A catalog image outage must not remove a line or its authoritative price.
    return null;
  }
}
