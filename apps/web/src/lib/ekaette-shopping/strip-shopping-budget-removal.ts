import { CLEAR_SHOPPING_BUDGET } from '@/config/clear-shopping-budget-pattern';

export function stripShoppingBudgetRemoval(text: string) {
  return text.replace(CLEAR_SHOPPING_BUDGET, '');
}
