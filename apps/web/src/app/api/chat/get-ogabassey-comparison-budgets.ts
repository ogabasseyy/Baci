import { analyzeFastCatalogBudget } from './fast-catalog-budget';

export function getOgabasseyComparisonBudgets(
  clauses: string[],
  firstModelEnd: number,
  currency: string
) {
  if (clauses.length !== 2) return undefined;
  const budgets = clauses.map((clause) =>
    analyzeFastCatalogBudget(clause, currency)
  );
  if (
    !budgets.every(({ hasBudget }) => hasBudget) &&
    !analyzeFastCatalogBudget(clauses[0].slice(firstModelEnd), currency)
      .hasBudget
  )
    return undefined;
  if (budgets.some(({ hasBudget, price }) => hasBudget && !price)) return null;
  return budgets.map(({ price }) => price);
}
