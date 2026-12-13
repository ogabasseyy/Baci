import { getOgabasseyPhoneSpecTopic } from '@/app/api/chat/get-ogabassey-phone-spec-topic';
import { matchOgabasseyPhoneModels } from '@/app/api/chat/match-ogabassey-phone-models';
import { shouldDeferPhoneIntent } from '@/app/api/chat/should-defer-phone-intent';
import type { ShoppingPlan } from '@/schemas/ekaette-shopping-plan';
import type { ShoppingState } from '@/schemas/ekaette-shopping-state';
import { phoneShoppingSpecTopics } from './phone-shopping-spec-topics';
import { projectShoppingPlanTarget } from './project-shopping-plan-target';

const ASK_FOR_REASON =
  /^why(?:\s+(?:is that|so)|\s+(?:did|do|would|should)\s+you\s+(?:recommend|pick|suggest|choose|favou?r(?:ite)?)\b[^.!?]*)?[.!?\s]*$/i;
const ASKS_FOR_BUYING_ADVICE =
  /\b(?:recommend|suggest)\b|\b(?:which|what)\b[^.!?]{0,80}\b(?:should i|would you)\s+(?:buy|pick|choose|get)\b|^\s*(?:please\s+)?(?:should (?:i|we)\s+(?:buy|pick|choose|get)\b|(?:is|are)\s+[^.!?]{0,80}\b(?:best|better)\b)/i;

export function planShoppingExplanation(
  current: string,
  previousQuestion: string | undefined,
  prior: ShoppingState
): ShoppingPlan | null {
  if (
    !ASK_FOR_REASON.test(current.trim()) ||
    !previousQuestion ||
    !ASKS_FOR_BUYING_ADVICE.test(previousQuestion) ||
    shouldDeferPhoneIntent(
      previousQuestion,
      matchOgabasseyPhoneModels(previousQuestion).length > 0
    )
  )
    return null;

  const named = matchOgabasseyPhoneModels(current);
  if (named.length > 1 || (!named.length && prior.targets.length !== 1))
    return null;
  const selected = prior.targets
    .map(projectShoppingPlanTarget)
    .filter((target) => !named.length || target.model === named[0].model);
  if (selected.length !== 1) return null;

  const currentTopic = getOgabasseyPhoneSpecTopic(current);
  // A mixed or excluded topic must go through the planner. A short follow-up
  // with no stated topic can reuse the prior criterion.
  if (currentTopic === null) return null;
  const topic = currentTopic ?? getOgabasseyPhoneSpecTopic(previousQuestion);
  const priority = (
    Object.keys(
      phoneShoppingSpecTopics
    ) as (keyof typeof phoneShoppingSpecTopics)[]
  ).find((key) => phoneShoppingSpecTopics[key] === topic);
  if (!priority) return null;
  return {
    intent: 'recommend',
    targets: selected,
    budget: prior.budget,
    priority,
  };
}
