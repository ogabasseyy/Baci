import {
  cleanUsableImage,
  usableImageUrl,
} from '@/lib/category-recent-carousel-selection';
import type { Product } from '../types';

export { cleanUsableImage, usableImageUrl };

export function hasCategoryRecentCarouselImage(
  products: readonly Product[],
  categoryImage?: string | null
): boolean {
  return (
    Boolean(cleanUsableImage(categoryImage)) || products.some(usableImageUrl)
  );
}
