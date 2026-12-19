import { expect, it } from 'vitest';
import { ownedProducts } from './catalogue-operands';
import { shoppingBudgetEvidence } from './shopping-budget-evidence';

it('does not take money from an unrelated sentence as a phone budget', () => {
  const input = 'iPhone 13. I paid ₦200000 yesterday.';
  const evidence = shoppingBudgetEvidence({
    text: input,
    input,
    currency: 'NGN',
    category: 'phones',
    spans: ownedProducts(input).spans,
    references: undefined,
    prior: undefined,
    proposal: undefined,
    action: 'stock',
  });
  expect(evidence.budget).toBeUndefined();
  expect(evidence.offerLimit).toBeUndefined();
});
