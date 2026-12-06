import { getOgabasseyPhoneSpecTopic } from '@/app/api/chat/get-ogabassey-phone-spec-topic';
import { matchOgabasseyPhoneModels } from '@/app/api/chat/match-ogabassey-phone-models';
import type { ShoppingPlan } from '@/schemas/ekaette-shopping-plan';
import type { ShoppingState } from '@/schemas/ekaette-shopping-state';
import { hasPhoneShoppingFollowUp } from './has-phone-shopping-follow-up';
import { phoneShoppingSpecTopics } from './phone-shopping-spec-topics';

const ASK_FOR_REASON =
  /^why(?:\s+(?:is that|so)|\s+did\s+you\s+(?:recommend|pick|suggest|choose|favou?r)\b[^.!?]*)?[.!?\s]*$/i;

export function planShoppingExplanation(
  current: string,
  previousQuestion: string | undefined,
  prior: ShoppingState
): ShoppingPlan | null {
  if (
    !ASK_FOR_REASON.test(current.trim()) ||
    !previousQuestion ||
    !hasPhoneShoppingFollowUp(previousQuestion)
  )
    return null;

  const named = matchOgabasseyPhoneModels(current);
  if (named.length > 1 || (!named.length && prior.targets.length !== 1))
    return null;
  const selected = prior.targets
    .map((target, reference) => ({ ...target, reference }))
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
