import {
  type CartItemIdentity,
  SHARED_CART_MAX_LINES,
} from '@baci/shared/cart';
import {
  catalogColorKey,
  catalogSelectionImage,
} from '@/lib/catalog-selection-image';
import { toImage } from '@/lib/chatwoot/product-card-to-image';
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

export function cartProductForLine(
  item: CartItemIdentity,
  product: CartProduct,
  photos: Map<string, VariantPhoto> | null,
  previous?: Product
): CartProduct {
  const { color_images, ...shell } = product;
  const color = item.options?.color ?? item.options?.colour;
  if (!item.variantId && !color) return shell;
  const selected = lineImage(item, photos, color_images);
  const missingVariant = Boolean(
    item.variantId && !selected && !photos?.has(item.variantId.toLowerCase())
  );
  // A legacy cache can contain the default black photo under a yellow line.
  // Require the same colour and the same variant, including colour-only lines.
  const prior = previous?.cartImageSelection;
  const cached =
    (missingVariant ||
      photos === null ||
      product.cartImageResolved === false) &&
    previous?.id === product.id &&
    prior &&
    (item.variantId
      ? typeof prior.variantId === 'string' &&
        prior.variantId.toLowerCase() === item.variantId.toLowerCase()
      : prior.variantId === undefined && Boolean(catalogColorKey(color))) &&
    catalogColorKey(prior.color) === catalogColorKey(color)
      ? toImage(previous.image)
      : undefined;
  const photo = selected ?? cached;
  const image = photo ?? PRODUCT_IMAGE_PLACEHOLDER_URL;
  return {
    ...previous,
    ...shell,
    image,
    imageLarge: image,
    cartImageSelection: photo
      ? { variantId: item.variantId, color }
      : undefined,
    cartImageResolved:
      !missingVariant &&
      (selected !== undefined || product.cartImageResolved !== false) &&
      (!item.variantId || photos !== null),
  };
}

function lineImage(
  item: CartItemIdentity,
  photos: Map<string, VariantPhoto> | null,
  color_images?: unknown
) {
  const color = item.options?.color ?? item.options?.colour;
  const variant = item.variantId
    ? photos?.get(item.variantId.toLowerCase())
    : undefined;
  return catalogSelectionImage(
    variant?.product_id?.toLowerCase() === item.productId.toLowerCase()
      ? variant
      : undefined,
    color_images,
    color
  );
}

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
    if (
      products.has(id) &&
      (item.options?.color ?? item.options?.colour) &&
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
