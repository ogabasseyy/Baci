import { readOgabasseyChatCardContext } from '@/app/api/chat/read-ogabassey-chat-card-context';
import type { ShoppingPlan } from '@/schemas/ekaette-shopping-plan';
import type { ShoppingState } from '@/schemas/ekaette-shopping-state';
// A failed SKU lookup affects references to that choice only. Let the
// planner route a new search, advice or service turn independently.
export function independentChoice(
  saved: ShoppingState | undefined,
  previous: { content: string } | undefined,
  plan: ShoppingPlan | null
) {
  const ids = saved?.productIds;
  if (
    saved?.targets.length !== 2 ||
    ids?.length !== 2 ||
    !ids[0] ||
    !ids[1] ||
    ids[0] === ids[1] ||
    !previous
  )
    return false;
  const failedId = readOgabasseyChatCardContext(previous.content)?.focus?.id;
  const unaffected =
    failedId === ids[0] ? 1 : failedId === ids[1] ? 0 : undefined;
  if (unaffected === undefined) return false;
  if (plan?.intent === 'recheck') return plan.selectionIndex === unaffected;
  return (
    plan?.intent === 'lookup' &&
    plan.targets.length === 1 &&
    plan.targets[0].reference === unaffected &&
    plan.targets[0].model.toLowerCase() === saved.targets[unaffected].model
  );
}
