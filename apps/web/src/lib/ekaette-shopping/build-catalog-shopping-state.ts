import type { OgabasseyChatTurn } from '@/app/api/chat/classify-ogabassey-chat-turn';
import { analyzeFastCatalogBudget } from '@/app/api/chat/fast-catalog-budget';
import type { FastCatalogReply } from '@/app/api/chat/fast-catalog-reply';
import { getOgabasseyComparisonBudgets } from '@/app/api/chat/get-ogabassey-comparison-budgets';
import { getOgabasseyComparisonClause } from '@/app/api/chat/get-ogabassey-comparison-clause';
import { matchOgabasseyPhoneModels } from '@/app/api/chat/match-ogabassey-phone-models';
import { resolveConversationBudgetLimit } from '@/app/api/chat/ogabassey-catalog-agent-budget';
import { resolvePhoneIntent } from '@/app/api/chat/ogabassey-phone-intent';
import { UUID_PATTERN } from '@/lib/chatwoot/product-card-uuid-pattern';
import { comparisonPriceOrder } from '@/lib/ekaette-shopping/comparison-price-order';
import { shoppingStateSchema } from '@/schemas/ekaette-shopping-state';

export function buildCatalogShoppingState(
  messages: OgabasseyChatTurn[],
  currency: string,
  events: FastCatalogReply['events'],
  targetProductIds?: FastCatalogReply['targetProductIds']
) {
  const productIds =
    targetProductIds ??
    events.flatMap(({ products }) => products.map(({ id }) => id));
  if (!productIds.length || !productIds.every((id) => UUID_PATTERN.test(id)))
    return;
  const intent = resolvePhoneIntent(messages);
  if (
    !intent ||
    intent.compareWithMissingReference ||
    intent.targets.length !== productIds.length
  )
    return;

  const named = matchOgabasseyPhoneModels(intent.latest);
  const perPhoneBudget =
    named.length === 2 && intent.targets.length === 2
      ? getOgabasseyComparisonBudgets(
          intent.targets.map((_, index) =>
            getOgabasseyComparisonClause(intent.latest, named, index)
          ),
          named[0].end,
          currency
        )
      : undefined;
  if (perPhoneBudget === null) return;
  const budget =
    !perPhoneBudget &&
    (analyzeFastCatalogBudget(intent.latest, currency).price ??
      resolveConversationBudgetLimit(messages, currency, 'phone'));
  const result = shoppingStateSchema.safeParse({
    version: 1,
    productIds,
    ...comparisonPriceOrder(
      productIds,
      events.flatMap((event) => event.products)
    ),
    targets: intent.targets.map((model, index) => {
      const { storage, colors, conditions } = intent.selectionFor(model, index);
      const limit = perPhoneBudget?.[index];
      return {
        model,
        storage,
        colors,
        conditions,
        ...(limit ? { budget: { ...limit, currency } } : {}),
      };
    }),
    budget: budget ? { ...budget, currency } : null,
  });
  return result.success ? result.data : undefined;
}
