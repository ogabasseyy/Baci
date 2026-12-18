import { expect, it } from 'vitest';
import { analyzeFastCatalogBudget } from '@/app/api/chat/fast-catalog-budget';
import { stripShoppingBudgetRemoval } from './strip-shopping-budget-removal';

it('does not require an amount when the shopper is removing a budget', () => {
  const text = 'Ignore the budget for the first one; keep the second as before';
  expect(
    analyzeFastCatalogBudget(stripShoppingBudgetRemoval(text), 'NGN')
  ).toMatchObject({
    invalid: false,
  });
});
