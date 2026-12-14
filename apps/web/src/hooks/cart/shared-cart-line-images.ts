import type { CartItemIdentity } from '@baci/shared/cart';
import { catalogSelectionImage } from '@/lib/catalog-selection-image';
import { PRODUCT_IMAGE_PLACEHOLDER_URL } from '@/lib/product-image';
import type { Product } from '@/lib/products';

type VariantPhoto = {
  product_id: string;
  attributes: unknown;
  primary_image: unknown;
  images: unknown;
};
type CartProduct = Product & {
  color_images?: unknown;
  cartImageResolved?: boolean;
};

export function needsCartProduct(
  item: CartItemIdentity,
  product?: CartProduct
) {
  return (
    !product ||
    (Boolean(item.variantId || (item.options?.color ?? item.options?.colour)) &&
      !product.cartImageResolved)
  );
}

/** One bounded public lookup for the selected variants, never the full SKU matrix. */
export async function fetchCartVariantPhotos(items: CartItemIdentity[]) {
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

export function cartProductForLine(
  item: CartItemIdentity,
  product: CartProduct,
  photos: Map<string, VariantPhoto> | null,
  previous?: Product
): CartProduct {
  const { color_images, ...shell } = product;
  const color = item.options?.color ?? item.options?.colour;
  if (!item.variantId && !color) return shell;
  const variant = item.variantId
    ? photos?.get(item.variantId.toLowerCase())
    : undefined;
  const selected = catalogSelectionImage(
    variant?.product_id?.toLowerCase() === item.productId.toLowerCase()
      ? variant
      : undefined,
    color_images,
    color
  );
  const image =
    selected ?? (color ? PRODUCT_IMAGE_PLACEHOLDER_URL : product.image);
  return {
    ...previous,
    ...shell,
    image,
    imageLarge: image,
    cartImageResolved: !item.variantId || photos !== null,
  };
}
