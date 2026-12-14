import { canonicalizeCommerceVariantAxis } from '@baci/shared/lib/commerce-variant-axis';
import { isRecord } from './chatwoot/product-card-is-record';
import { toImage } from './chatwoot/product-card-to-image';

function firstImage(images: unknown): string | undefined {
  if (!Array.isArray(images)) return;
  for (const value of images) {
    const image = toImage(value);
    if (image) return image;
  }
}

// Use the same outer-quote normalization as shared product variant media.
export function catalogColorKey(value: unknown) {
  return typeof value === 'string'
    ? value
        .trim()
        .replace(/^["']+|["']+$/g, '')
        .trim()
        .replace(/\s+/g, ' ')
        .toLowerCase()
    : '';
}

/** An empty or entirely invalid snapshot is not a usable colour gallery. */
export function hasCatalogColorGallery(value: unknown): boolean {
  return (
    isRecord(value) &&
    Object.entries(value).some(([name, images]) =>
      Boolean(catalogColorKey(name) && firstImage(images))
    )
  );
}

function matchesColor(attributes: unknown, selected: string) {
  if (!selected || attributes == null) return true;
  if (!isRecord(attributes)) return false;
  return Object.entries(attributes).every(
    ([axis, value]) =>
      canonicalizeCommerceVariantAxis(axis) !== 'color' ||
      catalogColorKey(value) === selected
  );
}

/** Match only catalog data for the selected variant or its exact colour. */
export function catalogSelectionImage(
  variant:
    | { primary_image?: unknown; images?: unknown; attributes?: unknown }
    | undefined,
  colorImages: unknown,
  color?: string
): string | undefined {
  const key = catalogColorKey(color);
  if (variant && matchesColor(variant.attributes, key)) {
    const image = toImage(variant.primary_image) ?? firstImage(variant.images);
    if (image) return image;
  }
  if (!key || !isRecord(colorImages)) return;
  for (const [name, gallery] of Object.entries(colorImages)) {
    if (catalogColorKey(name) !== key) continue;
    const image = firstImage(gallery);
    if (image) return image;
  }
}
