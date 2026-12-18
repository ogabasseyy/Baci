import { OGABASSEY_USED_IPHONE_BATTERY_HEALTH } from '@/config/ogabassey-used-iphone-battery-health';
import type { ShoppingState } from '@/schemas/ekaette-shopping-state';
import type { ResolvedAction } from './resolve-shopping-action';
import { sameBudget } from './same-budget';
import { sameOptions } from './same-options';

// Model specifications cannot verify the condition of an individual unit.
// Only an applicable merchant policy can supply a typical range.
export function unitHealthReply(
  merchantSlug: string | null | undefined,
  action: ResolvedAction,
  state: ShoppingState,
  prior?: ShoppingState
) {
  const covered =
    merchantSlug === 'ogabassey' &&
    action.query.every(
      (t) =>
        t.model.startsWith('iphone ') &&
        t.conditions.length === 1 &&
        t.conditions[0] === 'used'
    );
  const policy = covered
    ? OGABASSEY_USED_IPHONE_BATTERY_HEALTH
    : 'Battery health varies by unit. Ask for a current battery health reading for the exact device before buying.';
  const text =
    action.unitHealth === 'requirement'
      ? `I can’t confirm a unit meets that requirement. ${policy}`
      : policy;
  // An informational read does not verify a new SKU or replace a comparison.
  const unchanged =
    prior &&
    sameBudget(prior.budget, state.budget) &&
    action.saved.every((target, i) => {
      const index = action.plan.targets[i].reference;
      const old = index === undefined ? undefined : prior.targets[index];
      return (
        old &&
        old.model === target.model &&
        sameBudget(old.budget, target.budget) &&
        old.unverifiedRequirements === target.unverifiedRequirements &&
        sameOptions(old.colors, target.colors) &&
        sameOptions(old.storage, target.storage) &&
        sameOptions(old.conditions, target.conditions)
      );
    });
  return { reply: { events: [], text }, state: unchanged ? prior : state };
}
