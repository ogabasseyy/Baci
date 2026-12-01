import type { Product } from '@/types/product';

export type CategoryFeedListItem =
  | { kind: 'product'; id: string; product: Product; columnIndex: number }
  | { kind: 'category-mpu'; id: string };

/** Place the category inline MPU after 3 two-column rows (6 products). */
const CATEGORY_MPU_BREAK_COUNT = 6;

export function buildCategoryFeedItems(
  products: Product[],
  includeCategoryMpu: boolean,
  slug: string
): CategoryFeedListItem[] {
  const items: CategoryFeedListItem[] = [];
  const adInsertionIndex =
    products.length >= CATEGORY_MPU_BREAK_COUNT
      ? CATEGORY_MPU_BREAK_COUNT
      : products.length;

  products.forEach((product, productIndex) => {
    items.push({
      kind: 'product',
      id: product.id,
      product,
      columnIndex: productIndex % 2,
    });
    if (includeCategoryMpu && productIndex + 1 === adInsertionIndex) {
      items.push({
        kind: 'category-mpu',
        id: `category-mpu-${slug || 'all'}`,
      });
    }
  });

  return items;
}
