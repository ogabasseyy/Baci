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
    // A real outage can retry on the next snapshot. Back off a successful
    // negative lookup so a deleted SKU cannot trigger reads on every poll.
    cartImageRetryAt:
      missingVariant && photos !== null && product.cartImageResolved !== false
        ? Date.now() + 30_000
        : undefined,
    cartImageResolved:
      !missingVariant &&
      (selected !== undefined || product.cartImageResolved !== false) &&
      (!item.variantId || photos !== null),
  };
}
