import type { CartItemIdentity } from '@baci/shared/cart';
import { SHARED_CART_MAX_LINES } from '@baci/shared/cart';
import { catalogVariantColor } from '@/lib/catalog-variant-color';
import { lineImage } from './cart-line-image';
import type { CartProduct } from './cart-product-for-line';
import type { VariantPhoto } from './fetch-cart-variant-photos';
/** Batch the fallback only for active products still missing a selected photo. */
export async function fillCartGalleries(
  products: Map<string, CartProduct>,
  photos: Map<string, VariantPhoto> | null,
  items: CartItemIdentity[],
  merchantId: string
) {
  const needed = new Set<string>();
  for (const item of items) {
    const id = item.productId.toLowerCase();
    const row = item.variantId
      ? photos?.get(item.variantId.toLowerCase())
      : undefined;
    const declared =
      row?.product_id?.toLowerCase() === id
        ? catalogVariantColor(row.attributes)
        : undefined;
    if (
      products.has(id) &&
      (item.options?.color || item.options?.colour || declared) &&
      !lineImage(item, photos)
    )
      needed.add(id);
  }
  if (!needed.size) return;
  if (items.length > SHARED_CART_MAX_LINES) {
    for (const id of needed) {
      const product = products.get(id);
      if (product) products.set(id, { ...product, cartImageResolved: false });
    }
    return;
  }
  try {
    const { createClient } = await import('@/lib/supabase/client');
    const { data, error } = await createClient()
      .from('products')
      .select('id,color_images')
      .eq('merchant_id', merchantId)
      .in('id', [...needed])
      .retry(false)
      .abortSignal(AbortSignal.timeout(1500))
      .eq('status', 'active');
    if (!error && Array.isArray(data)) {
      for (const row of data) {
        const product = products.get(row.id);
        if (product && needed.delete(row.id)) {
          products.set(row.id, { ...product, color_images: row.color_images });
        }
      }
    }
  } catch {
    // The entire batch remains pending on a failed read.
  }
  // Missing rows in a successful batch also need a retry.
  for (const id of needed) {
    const product = products.get(id);
    if (product) products.set(id, { ...product, cartImageResolved: false });
  }
}
