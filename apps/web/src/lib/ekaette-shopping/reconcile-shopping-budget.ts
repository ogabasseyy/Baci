import { analyzeFastCatalogBudget } from '@/app/api/chat/fast-catalog-budget';
import { getFastCatalogBudgetCues } from '@/app/api/chat/get-fast-catalog-budget-cues';
import type { ShoppingPlan } from '@/schemas/ekaette-shopping-plan';
import { readShoppingAmounts } from './read-shopping-amounts';

// Local parsing verifies money and units. The planner determines whether a
// separated amount is a spending limit. Never recover a range, conversion,
// malformed amount, or conflicting interpretation of two different sums.
function detachedLimit(
  text: string,
  currency: string,
  plan?: ShoppingPlan | null
) {
  const proposed = plan?.budget;
  if (
    !proposed ||
    proposed.currency !== currency ||
    !plan.targets.length ||
    plan.targets.some((t) => t.budget) ||
    !['lookup', 'recommend', 'compare'].includes(plan.intent)
  )
    return;
  const { cues } = getFastCatalogBudgetCues(text);
  if (cues.length !== 1) return;
  const [cue] = cues;
  // Recover only a detached budget declaration ending in a single amount.
  // Other operators must keep the original parser's rejection.
  if (!/\bbudget\b/i.test(cue.phrase)) return;
  const words = text
    .split(/\s+/u)
    .filter((token) => /[\p{N}\p{Sc}]/u.test(token));
  if (
    words.length !== 1 ||
    !text.slice(cue.start + cue.phrase.length).includes(words[0])
  )
    return;
  // Require a complete affirmative declaration. A numerical agreement
  // alone cannot establish direction, polarity, or currency.
  const start = text.indexOf(words[0]);
  const declaration = text.slice(0, start).trim();
  if (
    !/^(?:(?:my|our|the) )?budget (?:(?:has |just |has just )?(?:dropped|changed|risen|increased|decreased|fallen|gone down|gone up) to|(?:my |our )?[\p{L}]+ agreed to is|is now|now is)$/iu.test(
      declaration
    )
  )
    return;
  const trailing = text.slice(start + words[0].replace(/[.!?;]+$/u, '').length);
  if (!/^\s*(?:[.!?;]|$)/u.test(trailing)) return;
  const amounts = readShoppingAmounts(text, currency);
  if (amounts.size !== 1 || !amounts.has(proposed.amount)) return;
  return {
    amount: proposed.amount,
    exclusive: cue.exclusive || proposed.exclusive,
  };
}

export function reconcileShoppingBudget(
  text: string,
  currency: string,
  plan?: ShoppingPlan | null
) {
  const local = analyzeFastCatalogBudget(text, currency);
  if (
    !local.invalid ||
    local.ambiguousCurrency ||
    local.unsupportedCurrency ||
    local.ambiguousMax
  )
    return local;
  const price = detachedLimit(text, currency, plan);
  if (price && local.priorBudgetComparison === 'strict') price.exclusive = true;
  return price ? { ...local, price, invalid: false } : local;
}
