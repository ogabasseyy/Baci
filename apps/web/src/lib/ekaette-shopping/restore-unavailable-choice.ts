import type { ShoppingState } from '@/schemas/ekaette-shopping-state';

// An unsuccessful refinement may change the budget without selecting a new SKU.
export function restoreUnavailableChoice(
  prior: ShoppingState,
  next: ShoppingState,
  reference?: number
): ShoppingState {
  const retain = (oldIndex: number, newIndex: number) => ({
    ...prior.targets[oldIndex],
    budget: next.targets[newIndex].budget,
    originalBudgetExclusive: next.targets[newIndex].originalBudgetExclusive,
  });
  if (
    prior.targets.length === next.targets.length &&
    next.targets.every((item, i) => prior.targets[i].model === item.model)
  ) {
    return {
      ...prior,
      focusedIndex: next.focusedIndex ?? prior.focusedIndex,
      budget: next.budget,
      targets: prior.targets.map((_, i) => retain(i, i)),
    };
  }
  if (prior.targets.length !== 2 || next.targets.length !== 1) return next;
  const model = next.targets[0].model;
  const matches = prior.targets.flatMap((target, i) =>
    target.model === model ? [i] : []
  );
  const index = reference ?? (matches.length === 1 ? matches[0] : undefined);
  if (index === undefined || !matches.includes(index)) return next;
  const pin = prior.selectedSkus?.[index];
  const id = pin?.productId ?? prior.productIds?.[index];
  return {
    version: 1,
    budget: next.budget,
    priority: prior.priority,
    ...(prior.journey ? { journey: prior.journey } : {}),
    targets: [retain(index, 0)],
    ...(id ? { productIds: [id] } : {}),
    ...(pin ? { selectedSkus: [pin] } : {}),
  };
}
