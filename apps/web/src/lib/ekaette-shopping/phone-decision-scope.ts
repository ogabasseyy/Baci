import { shouldDeferPhoneIntent } from '@/app/api/chat/should-defer-phone-intent';
import type { ShoppingPlan } from '@/schemas/ekaette-shopping-plan';
import type { ShoppingState } from '@/schemas/ekaette-shopping-state';
import { phoneShoppingSpecTopics } from './phone-shopping-spec-topics';
import { resolveLookupReference } from './resolve-lookup-reference';
export function phoneDecisionScope(
  latest: string,
  hasModel: boolean,
  decision: ShoppingPlan | null | undefined,
  prior: ShoppingState | undefined
) {
  const target = decision?.targets[0];
  const resolvedReference = Boolean(
    resolveLookupReference(decision, prior) &&
      target &&
      (target.storage.length ||
        target.conditions.length ||
        target.colors.length)
  );
  // The planner can resolve a technical question whose wording alone is
  // ambiguous. Keep the hard scope checks and require grounded targets below.
  const technicalDiscussion = Boolean(
    decision?.technicalDiscussion &&
      (decision.intent === 'lookup' || decision.intent === 'compare') &&
      decision.priority &&
      decision.priority in phoneShoppingSpecTopics &&
      decision.targets.length &&
      (hasModel ||
        decision.targets.every(
          (t) =>
            t.reference !== undefined &&
            prior?.targets[t.reference]?.model === t.model.toLowerCase()
        ))
  );
  return {
    technicalDiscussion,
    defer: shouldDeferPhoneIntent(
      latest,
      hasModel,
      resolvedReference,
      technicalDiscussion
    ),
  };
}
