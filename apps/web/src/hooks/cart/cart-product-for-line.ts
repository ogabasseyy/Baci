import type { CartItemIdentity } from '@baci/shared/cart';
import { catalogColorKey } from '@/lib/catalog-color-key';
import { toImage } from '@/lib/chatwoot/product-card-to-image';
import { PRODUCT_IMAGE_PLACEHOLDER_URL } from '@/lib/product-image';
import type { Product } from '@/lib/products';
import { lineImage } from './cart-line-image';
import type { VariantPhoto } from './fetch-cart-variant-photos';

export type CartProduct = Product & {
  color_images?: unknown;
  cartImageResolved?: boolean;
  cartImageRetryAt?: number;
};

export function cartProductForLine(
  item: CartItemIdentity,
  product: CartProduct,
  photos: Map<string, VariantPhoto> | null,
  previous?: CartProduct
): CartProduct {
  const { color_images, ...shell } = product;
  const color = item.options?.color ?? item.options?.colour;
  if (!item.variantId && !color) return shell;
  const selected = lineImage(item, photos, color_images, product.image);
  const missingVariant = Boolean(
    item.variantId && !selected && !photos?.has(item.variantId.toLowerCase())
  );
  // A legacy cache can contain the default black photo under a yellow line.
  // Require the same colour and the same variant, including colour-only lines.
  const { color_images: _previousGallery, ...priorShell } = previous ?? {};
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
    ...priorShell,
    ...shell,
    image,
    imageLarge: image,
    cartImageSelection: photo
      ? { variantId: item.variantId, color }
      : undefined,
    // Back off both failed and negative reads. A cached photo is usable for
    // display but only a fresh match completes hydration.
    cartImageRetryAt: selected ? undefined : Date.now() + 30_000,
    cartImageResolved: Boolean(selected),
  };
}
