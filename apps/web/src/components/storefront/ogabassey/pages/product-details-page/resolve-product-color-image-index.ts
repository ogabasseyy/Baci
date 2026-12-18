import type { NormalizedProductDetails } from './product-normalization';

/**
 * Resolves the gallery image index corresponding to the newly chosen color
 * option, falling back to positional image matching when no map entry exists.
 */
export function resolveProductColorImageIndex(
  productData: Pick<
    NormalizedProductDetails,
    'colorImages' | 'colors' | 'images'
  >,
  colorIndex: number
): number {
  const colorName = productData.colors[colorIndex]?.name;
  const colorImage = colorName
    ? productData.colorImages[colorName]?.[0]
    : undefined;
  if (colorImage) {
    const imageIndex = productData.images.findIndex(
      (image) => image === colorImage
    );
    return imageIndex >= 0 ? imageIndex : 0;
  }

  return colorIndex < productData.images.length ? colorIndex : 0;
}
