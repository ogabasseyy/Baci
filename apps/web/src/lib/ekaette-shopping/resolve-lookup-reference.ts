import type { ShoppingPlan } from '@/schemas/ekaette-shopping-plan';
import type { ShoppingState } from '@/schemas/ekaette-shopping-state';
import { readPhoneOptionEvidence } from './read-phone-option-evidence';
import { referencesPreviousComparison } from './references-previous-comparison';
import { suggestedPhoneTarget } from './suggested-phone-target';

// Resolve a single link from the plan to the active choice. Prior state can
// supply preferences, never proof of identity, price, or availability.
export function resolveLookupReference(
  plan?: ShoppingPlan | null,
  prior?: ShoppingState
) {
  if (!prior || !plan || plan.targets.length !== 1) return;
  const explanation = plan.intent === 'recommend' && plan.buyingGoal?.explain;
  if (plan.intent !== 'lookup' && !explanation) return;
  const [target] = plan.targets;
  const index = target.reference;
  if (
    index === undefined ||
    prior.targets[index]?.model !== target.model.toLowerCase()
  )
    return;
  if (
    prior.targets.length !== 1 &&
    index !== (prior.focusedIndex ?? prior.suggestion?.index)
  )
    return;
  const suggested = suggestedPhoneTarget(prior, index);
  // An explanation can only refer to the actual suggestion. The offer
  // resolver rechecks its product and capacity without pinning a new SKU.
  if (explanation && (!suggested || !prior.productIds?.[index])) return;
  return { index, suggested: explanation ? undefined : suggested };
}

// A lookup may echo the previous comparison as context. Collapse only a
// verified, empty peer when the other target is the active reference and
// the shopper supplied a change to that target. Keep its original index.
export function focusLookup(
  plan: ShoppingPlan,
  prior: ShoppingState | undefined,
  latest: string
) {
  if (
    plan.intent !== 'lookup' ||
    plan.targets.length !== 2 ||
    prior?.targets.length !== 2 ||
    plan.selectionIndex !== undefined ||
    plan.modelPreference != null ||
    plan.technicalDiscussion ||
    /\b(?:both|them|they|each|either|all|these|those|phones|models)\b/i.test(
      latest
    ) ||
    referencesPreviousComparison(latest)
  )
    return plan;
  const active = plan.targets.find((t) => t.reference !== undefined);
  const peer = plan.targets.find((t) => t.reference === undefined);
  if (
    !active ||
    !peer ||
    peer.unverifiedRequirements ||
    peer.budget ||
    peer.storage.length ||
    peer.conditions.length ||
    peer.colors.length ||
    peer.optionEvidence ||
    !active.optionEvidence
  )
    return plan;
  const focused = { ...plan, targets: [active] };
  const lookup = resolveLookupReference(focused, prior);
  if (
    !lookup ||
    prior.targets[1 - lookup.index].model !== peer.model.toLowerCase() ||
    peer.model.toLowerCase() === active.model.toLowerCase()
  )
    return plan;
  const change = readPhoneOptionEvidence(
    latest,
    active,
    true,
    Boolean(lookup.suggested)
  );
  return change.colors.length ||
    change.storage.length ||
    change.conditions.length
    ? focused
    : plan;
}
