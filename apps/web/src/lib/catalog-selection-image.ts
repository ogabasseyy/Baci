import { catalogColorKey } from './catalog-color-key';
import { catalogVariantColor } from './catalog-variant-color';
import { isRecord } from './chatwoot/product-card-is-record';
import { toImage } from './chatwoot/product-card-to-image';

function firstImage(images: unknown): string | undefined {
  if (!Array.isArray(images)) return;
  for (const value of images) {
    const image = catalogImage(value);
    if (image) return image;
  }
}

// Match the outer-quote normalization in shared product-variant-media-normalize.
function unquote(value: unknown) {
  return typeof value === 'string'
    ? value
        .trim()
        .replace(/^["']+|["']+$/g, '')
        .trim()
    : '';
}

function catalogImage(value: unknown) {
  return toImage(unquote(isRecord(value) ? value.url : value));
}

/** Match only catalog data for the selected variant or its exact colour. */
export function catalogSelectionImage(
  variant:
    | { primary_image?: unknown; images?: unknown; attributes?: unknown }
    | undefined,
  colorImages: unknown,
  color?: string
): string | undefined {
  const declared = catalogVariantColor(variant?.attributes);
  const key = catalogColorKey(color) || declared;
  if (
    variant &&
    declared !== null &&
    (variant.attributes == null || isRecord(variant.attributes)) &&
    (!declared || declared === key)
  ) {
    const image =
      catalogImage(variant.primary_image) ?? firstImage(variant.images);
    if (image) return image;
  }
  if (!key || !isRecord(colorImages)) return;
  for (const [name, gallery] of Object.entries(colorImages)) {
    if (catalogColorKey(name) !== key) continue;
    const image = firstImage(gallery);
    if (image) return image;
  }
}
