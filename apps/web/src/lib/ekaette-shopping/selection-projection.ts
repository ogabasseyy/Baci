import type { ShoppingPlan } from '@/schemas/ekaette-shopping-plan';
import type { ShoppingState } from '@/schemas/ekaette-shopping-state';
import { sameOptions } from './same-options';
export function selectionPins(
  plan: ShoppingPlan,
  prior: ShoppingState | undefined,
  targets: ShoppingState['targets'],
  semantic: boolean
) {
  const priorIndices = targets.map((target, index) => {
    const ref = plan.targets[index].reference;
    if (semantic || ref !== undefined) return ref;
    const matches = prior?.targets.flatMap((t, i) =>
      t.model === target.model ? [i] : []
    );
    return matches?.length === 1 ? matches[0] : undefined;
  });
  const pins = targets.map((target, index) => {
    const previousIndex = priorIndices[index];
    if (previousIndex === undefined) return null;
    const previous = prior?.targets[previousIndex];
    const pin = prior?.selectedSkus?.[previousIndex];
    return previous &&
      pin &&
      previous.model === target.model &&
      sameOptions(previous.storage, target.storage) &&
      sameOptions(previous.colors, target.colors) &&
      sameOptions(previous.conditions, target.conditions)
      ? pin
      : null;
  });
  return { priorIndices, pins };
}
