import type { Product } from '@/types/product';

export type CategoryFeedListItem =
  | { kind: 'product'; id: string; product: Product; columnIndex: number }
  | { kind: 'category-mpu'; id: string };

const CATEGORY_TITLES: Record<string, string> = {
  all: 'All Products',
  iphones: 'iPhones',
  samsung: 'Samsung',
  laptops: 'Laptops',
  accessories: 'Accessories',
  tablets: 'Tablets',
  smartwatches: 'Smart Watches',
};

export const PHONE_CATEGORY_SLUGS = ['phones', 'smartphones', 'mobile-phones'];

export function getCategoryTitle(slug: string): string {
  if (!slug || typeof slug !== 'string' || slug.trim().length === 0) {
    return 'Category';
  }
  const sanitized = slug.replace(/[^a-zA-Z0-9-]/g, '').toLowerCase();
  return (
    CATEGORY_TITLES[sanitized] ||
    sanitized.charAt(0).toUpperCase() + sanitized.slice(1).replace(/-/g, ' ') ||
    'Category'
  );
}

/**
 * Place the category inline MPU after 3 two-column rows (6 products), or after
 * the final product when a resolved category has fewer than 6 products so thin
 * categories still render their single inline MPU.
 */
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
