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
  const gap = text.slice(cue.start + cue.phrase.length, text.indexOf(words[0]));
  if (
    !/\b(?:is|to|now|at)\s*$/i.test(gap) ||
    /\b(?:between|minimum|least|from|over|above|more|greater|exceed|starting|range|under|below|less|not|without)\b/i.test(
      gap
    ) ||
    !/^\s*(?:[.!?;]|$)/u.test(
      text.slice(
        text.indexOf(words[0]) + words[0].replace(/[.!?;]+$/u, '').length
      )
    )
  )
    return;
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
  return price ? { ...local, price, invalid: false } : local;
}
