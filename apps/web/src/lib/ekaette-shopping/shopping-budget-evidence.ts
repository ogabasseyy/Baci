import { analyzeFastCatalogBudget } from '@/app/api/chat/fast-catalog-budget';
import { merchantSearchTerms } from '@/app/api/chat/fast-catalog-intent';
import { getOgabasseyComparisonBudgets } from '@/app/api/chat/get-ogabassey-comparison-budgets';
import { getOgabasseyComparisonClause } from '@/app/api/chat/get-ogabassey-comparison-clause';
import { merchantLookupSubject } from '@/app/api/chat/get-phone-lookup-subject';
import { isChoiceReference } from '@/app/api/chat/get-phone-option-attachment';
import { COMPARISON_REQUEST } from '@/app/api/chat/get-referenced-phone-comparison-clauses';
import { splitSharedPhoneComparisonOptions } from '@/app/api/chat/split-shared-phone-comparison-options';
import { CLEAR_SHOPPING_BUDGET } from '@/config/clear-shopping-budget-pattern';
import type { ShoppingState } from '@/schemas/ekaette-shopping-state';
import {
  isCatalogueSelection,
  needsMerchantSubject,
  type ownedProducts,
} from './catalogue-operands';
import { budgetRemovalScope } from './preserve-shopping-budgets';
import type { Advice } from './private-interpretation';
import { spendingAnswer, verifiedBudget } from './read-shopping-amounts';

export function shoppingBudgetEvidence({
  text,
  currency,
  category,
  spans,
  input,
  references,
  prior,
  proposal,
  action,
  categoryGoal,
}: {
  text: string;
  currency: string;
  category: string | undefined;
  spans: ReturnType<typeof ownedProducts>['spans'];
  input: string;
  references: [string, string] | undefined;
  prior: ShoppingState | undefined;
  proposal: ShoppingState['budget'] | undefined;
  action: Advice['action'] | undefined;
  categoryGoal?: true;
}) {
  const amount = verifiedBudget(
    text,
    currency,
    prior?.coaching?.missingDecisionInput === 'budget'
  );
  // The money field is owned by the same validated shopping request.
  // Never copy a bare or free-standing amount from another sentence.
  const pending = prior?.coaching?.missingDecisionInput === 'budget';
  // A semantic topic is never evidence of what a number measures.
  // Only the catalogue expression immediately owning the currency span,
  // or a standalone answer to a pending question, can disclose a limit.
  const limit = analyzeFastCatalogBudget(text, currency);
  const prefix =
    amount && limit.priceStart !== undefined
      ? text.slice(0, limit.priceStart).trim()
      : undefined;
  // The merchant's local search can own a price span even when the
  // device connector has no identifier for the requested item.
  // The private classifier can identify a category-level buying goal.
  // It cannot erase a connector model or an accessory compatibility target.
  const goal =
    !!categoryGoal &&
    action === 'recommend' &&
    !spans.length &&
    !!category &&
    ['phones', 'laptops', 'tablets'].includes(category);
  const namedMerchandise =
    !goal && needsMerchantSubject(category, text, currency);
  const merchantSubject =
    prefix &&
    !spans.length &&
    (action === 'price' ||
      action === 'stock' ||
      (action === 'recommend' && namedMerchandise))
      ? action === 'recommend'
        ? merchantSearchTerms(prefix, currency)
        : merchantLookupSubject(prefix, currency)
      : null;
  // Unverified merchandise cannot establish a conversation budget.
  // Only the local lookup may use this bound for the very same operand.
  const offerLimit =
    merchantSubject &&
    Array.from(
      new Intl.Segmenter('en', { granularity: 'sentence' }).segment(text)
    ).length === 1
      ? amount
      : undefined;
  // Shared modifiers belong to the pair only when the complete clause
  // contains the same verified limit. Never widen a per-item price.
  const pair =
    spans.length === 2 ? splitSharedPhoneComparisonOptions(input) : undefined;
  const shared =
    pair?.shared &&
    amount &&
    isCatalogueSelection(pair.scoped, true) &&
    verifiedBudget(pair.shared, currency)?.amount === amount.amount;
  const direct =
    prefix !== undefined &&
    (!!shared ||
      (goal &&
        Array.from(
          new Intl.Segmenter('en', { granularity: 'sentence' }).segment(text)
        ).length === 1) ||
      (prefix
        ? isCatalogueSelection(prefix)
        : pending || isCatalogueSelection(text)));
  const standalone = pending && amount && spendingAnswer(text, currency);
  // Only a primary planner sees prose and can independently confirm a
  // complex limit. It cannot authorize disclosure on this recovery turn.
  const confirmed =
    proposal &&
    amount &&
    proposal.amount === amount.amount &&
    proposal.currency === amount.currency &&
    Array.from(
      new Intl.Segmenter('en', { granularity: 'sentence' }).segment(text)
    ).length === 1;
  // A reference binds to the saved merchant-currency ceiling, independently
  // of coaching. An unresolved replacement never revives an old amount.
  const inherited =
    limit.referencesPriorBudget &&
    !limit.hasBudget &&
    !limit.invalid &&
    !limit.ambiguousCurrency &&
    !limit.unsupportedCurrency &&
    prior?.budget?.currency === currency
      ? {
          ...prior.budget,
          exclusive:
            prior.budget.exclusive || limit.priorBudgetComparison === 'strict',
        }
      : undefined;
  const removal =
    prior &&
    !limit.price &&
    !limit.unsupportedCurrency &&
    !limit.ambiguousCurrency
      ? CLEAR_SHOPPING_BUDGET.exec(text)
      : null;
  const withdrawal = removal
    ? (budgetRemovalScope(text, removal) ?? ('all' as const))
    : undefined;
  // Use the catalogue's operand boundaries for money as well as options.
  // Keep the original order of an explicit model and a saved reference.
  const referenceFirst = references && text.startsWith(references[0]);
  const clauses =
    spans.length === 2
      ? [0, 1].map((i) => getOgabasseyComparisonClause(input, spans, i))
      : references && spans.length === 1
        ? referenceFirst
          ? references
          : references.toReversed()
        : undefined;
  const scoped =
    clauses && limit.hasBudget
      ? getOgabasseyComparisonBudgets(
          clauses,
          referenceFirst ? 0 : spans[0].end,
          currency
        )
      : undefined;
  const verified =
    clauses &&
    scoped?.every((price, i) => {
      if (!price) return true;
      const part = clauses[i];
      const span = analyzeFastCatalogBudget(part, currency);
      if (
        span.priceStart === undefined ||
        verifiedBudget(part, currency)?.amount !== price.amount
      )
        return false;
      const prefix = part
        .slice(0, span.priceStart)
        .replace(COMPARISON_REQUEST, ' ')
        .trim();
      if (references && i === (referenceFirst ? 0 : 1))
        return isChoiceReference(prefix);
      return isCatalogueSelection(prefix, true);
    });
  const targetBudgets = verified
    ? scoped?.map((price) => (price ? { ...price, currency } : undefined))
    : undefined;
  const budget =
    withdrawal || scoped !== undefined
      ? undefined
      : direct || standalone || confirmed
        ? amount
        : inherited;
  const requiresBudgetClarification =
    !targetBudgets &&
    !withdrawal &&
    !budget &&
    (limit.hasBudget ||
      limit.invalid ||
      limit.ambiguousCurrency ||
      limit.unsupportedCurrency ||
      limit.referencesPriorBudget);
  return {
    budget,
    targetBudgets,
    offerLimit,
    withdrawal,
    requiresBudgetClarification,
    namedMerchandise,
  };
}
