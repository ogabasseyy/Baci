import { isRecord } from './chatwoot/product-card-is-record';
import { toImage } from './chatwoot/product-card-to-image';

function firstImage(images: unknown): string | undefined {
  if (!Array.isArray(images)) return;
  for (const value of images) {
    const image = toImage(value);
    if (image) return image;
  }
}

/** Match only catalog data for the selected variant or its exact colour. */
export function catalogSelectionImage(
  variant: { primary_image?: unknown; images?: unknown } | undefined,
  colorImages: unknown,
  color?: string
): string | undefined {
  const image = toImage(variant?.primary_image) ?? firstImage(variant?.images);
  if (image) return image;
  const key = color?.trim().toLowerCase();
  if (!key || !isRecord(colorImages)) return;
  const gallery = Object.entries(colorImages).find(
    ([name]) => name.trim().toLowerCase() === key
  );
  return firstImage(gallery?.[1]);
}
