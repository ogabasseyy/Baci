import { prioritizeSmartphoneProducts } from '@baci/shared/storefront/prioritize-smartphone-products';
import type { Product } from '../types';

function sortProductsByExpectedIds(
  products: readonly Product[],
  expectedIdOrder: readonly string[]
): Product[] {
  const rank = new Map<string, number>();
  for (const [index, id] of expectedIdOrder.entries()) {
    const key = String(id);
    if (!rank.has(key)) {
      rank.set(key, index);
    }
  }

  const matched: Product[] = [];
  const unmatched: Product[] = [];
  for (const product of products) {
    if (rank.has(String(product.id))) {
      matched.push(product);
    } else {
      unmatched.push(product);
    }
  }

  matched.sort(
    (a, b) =>
      (rank.get(String(a.id)) ?? Number.MAX_SAFE_INTEGER) -
      (rank.get(String(b.id)) ?? Number.MAX_SAFE_INTEGER)
  );
  return [...matched, ...prioritizeSmartphoneProducts(unmatched)];
}

/**
 * Keep the server-rendered initial slice pinned in its exact indices so
 * fallback-cached images and above-fold card positions stay stable, while
 * appending deduplicated fetched items in SSR feed order when `expectedIdOrder`
 * is provided (falling back to smartphone prioritization otherwise).
 */
export function mergeHomeGridProducts(
  initialProducts: readonly Product[],
  fetchedProducts: readonly Product[],
  maxTotalCount?: number,
  expectedIdOrder?: readonly string[]
): Product[] {
  const seenIds = new Set(initialProducts.map((product) => String(product.id)));
  const remaining = fetchedProducts.filter((product) => {
    const key = String(product.id);
    if (seenIds.has(key)) {
      return false;
    }
    seenIds.add(key);
    return true;
  });

  const orderedTail =
    expectedIdOrder && expectedIdOrder.length > 0
      ? sortProductsByExpectedIds(remaining, expectedIdOrder)
      : prioritizeSmartphoneProducts(remaining);

  const merged = [...initialProducts, ...orderedTail];
  if (
    typeof maxTotalCount === 'number' &&
    maxTotalCount > initialProducts.length
  ) {
    return merged.slice(0, maxTotalCount);
  }
  return merged;
}
