export interface CatalogBudgetLimit {
  amount: number;
  exclusive: boolean;
}

// The ranked search RPC takes an inclusive numeric upper bound. Apply
// strictness before pagination so boundary offers cannot crowd out matches.
export function catalogSearchCeiling(budget: CatalogBudgetLimit) {
  return budget.exclusive
    ? budget.amount * (1 - Number.EPSILON)
    : budget.amount;
}

// Catalogue rows and displayed cards carry the same minimum in different
// representations. A spending limit applies to the smallest payable order.
export function minimumPurchaseCost(item: {
  price?: unknown;
  minimum_order_quantity?: unknown;
  minimumOrderQuantity?: unknown;
}) {
  const quantity =
    item.minimum_order_quantity ?? item.minimumOrderQuantity ?? 1;
  return typeof item.price === 'number' &&
    typeof quantity === 'number' &&
    Number.isSafeInteger(quantity)
    ? item.price * Math.max(1, quantity)
    : Number.NaN;
}

export function isProductWithinBudget(
  price: unknown,
  budget: CatalogBudgetLimit | undefined
): boolean {
  if (!budget) return true;
  if (typeof price !== 'number' || !Number.isFinite(price)) return false;
  return budget.exclusive ? price < budget.amount : price <= budget.amount;
}

export function constrainSearchParamsWithBudget<
  T extends { maxPrice?: number; minPrice?: number },
>(params: T, budget: CatalogBudgetLimit | undefined): T {
  if (!budget) return params;
  const ceiling = catalogSearchCeiling(budget);
  const maxPrice =
    typeof params.maxPrice === 'number' && Number.isFinite(params.maxPrice)
      ? Math.min(params.maxPrice, ceiling)
      : ceiling;

  // Keep any caller/model minPrice intact instead of widening downward when
  // minPrice > maxPrice so contradictory ranges fail closed as empty results.
  return {
    ...params,
    maxPrice,
  };
}
