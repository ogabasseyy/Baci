import { CLEAR_SHOPPING_BUDGET } from '@/app/api/chat/fast-catalog-language';

export function stripShoppingBudgetRemoval(text: string) {
  return text.replace(CLEAR_SHOPPING_BUDGET, '');
}
