import 'server-only';

import {
  handleGetProductDetails,
  handleSearchProducts,
} from '@/ai/chat-catalog-handlers';
import { researchEkaetteProductSpecs } from '@/ai/ekaette-product-research';
import type { OgabasseyChatTurn } from '@/app/api/chat/classify-ogabassey-chat-turn';
import { analyzeFastCatalogBudget } from '@/app/api/chat/fast-catalog-budget';
import { getOgabasseyPhoneSpecTopic } from '@/app/api/chat/get-ogabassey-phone-spec-topic';
import { getOgabasseyShoppingHistory } from '@/app/api/chat/get-ogabassey-shopping-history';
import { matchOgabasseyPhoneModels } from '@/app/api/chat/match-ogabassey-phone-models';
import { resolveConversationBudgetLimit } from '@/app/api/chat/ogabassey-catalog-agent-budget';
import { resolveOgabasseyCommerceContext } from '@/app/api/chat/ogabassey-commerce-context';
import {
  OGABASSEY_NEGOTIATION,
  OGABASSEY_OPENAI_MODEL_ID,
} from '@/app/api/chat/ogabassey-model-providers';
import { resolvePhoneIntent } from '@/app/api/chat/ogabassey-phone-intent';
import { answerPhoneShopping } from '@/app/api/chat/ogabassey-phone-shopping';
import { requestsPhoneListingFacts } from '@/app/api/chat/requests-phone-listing-facts';
import { shouldDeferPhoneIntent } from '@/app/api/chat/should-defer-phone-intent';
import type { AgenticChatTenant } from '@/lib/agentic/agentic-chat-tenant';
import { isProductStockManaged } from '@/lib/chatwoot/product-card-is-stock-managed';
import { parentEffectiveStock } from '@/lib/chatwoot/product-card-parent-effective-stock';
import { projectChatwootProductCard } from '@/lib/chatwoot/product-card-projection';
import { UUID_PATTERN } from '@/lib/chatwoot/product-card-uuid-pattern';
import { readStorefrontPdpCoreSnapshot } from '@/lib/storefront-pdp-core-snapshot';
import { createPublicClient } from '@/lib/supabase/public';
import type { ShoppingState } from '@/schemas/ekaette-shopping-state';
import { admitPaidPhoneShopping } from './admit-paid-phone-shopping';
import { attachShoppingProductIds } from './attach-shopping-product-ids';
import { buildCatalogShoppingState } from './build-catalog-shopping-state';
import { compileShoppingIntent } from './compile-shopping-intent';
import { groundPhoneShoppingPlan } from './ground-phone-shopping-plan';
import { hasPhoneShoppingFollowUp } from './has-phone-shopping-follow-up';
import { isPhoneShoppingRetry } from './is-phone-shopping-retry';
import { planShoppingExplanation } from './plan-shopping-explanation';
import { planShoppingFallback } from './plan-shopping-fallback';
import { planShoppingTurn } from './plan-shopping-turn';
import { preserveShoppingBudgets } from './preserve-shopping-budgets';
import { rankPhoneSpecs } from './rank-phone-specs';
import { readUsedIphoneBatteryGuidance } from './read-used-iphone-battery-guidance';
import { rechecksCurrentPhoneChoice } from './rechecks-current-phone-choice';
import { stripShoppingBudgetRemoval } from './strip-shopping-budget-removal';

export async function runPhoneShoppingTurn(input: {
  messages: OgabasseyChatTurn[];
  tenant: AgenticChatTenant;
  deadlineMs: number;
  signal: AbortSignal;
  prior?: ShoppingState;
  legacyFallback?: boolean;
}) {
  const { tenant, signal } = input;
  const messages = getOgabasseyShoppingHistory(input.messages);
  const prior =
    messages.length === input.messages.length ? input.prior : undefined;
  const latest = messages.at(-1);
  if (
    latest?.role !== 'user' ||
    signal.aborted ||
    OGABASSEY_NEGOTIATION.test(latest.content) ||
    resolveOgabasseyCommerceContext(messages).guarded
  )
    return null;
  const latestModels = matchOgabasseyPhoneModels(latest.content);
  if (shouldDeferPhoneIntent(latest.content, latestModels.length > 0))
    return null;
  const withoutBudgetRemoval = stripShoppingBudgetRemoval(latest.content);
  const localBudget = analyzeFastCatalogBudget(
    withoutBudgetRemoval,
    tenant.currencyCode
  );
  if (
    localBudget.invalid ||
    localBudget.ambiguousCurrency ||
    localBudget.unsupportedCurrency
  )
    return null;
  const budgetChange = localBudget.price
    ? { ...localBudget.price, currency: tenant.currencyCode }
    : withoutBudgetRemoval !== latest.content
      ? null
      : undefined;
  const battery = readUsedIphoneBatteryGuidance(
    tenant.merchantSlug,
    latest.content,
    prior,
    latestModels,
    budgetChange
  );
  if (
    battery &&
    (battery.intent === 'question' || battery.state) &&
    !requestsPhoneListingFacts(withoutBudgetRemoval)
  )
    return {
      reply: { events: [], text: battery.text },
      state: battery.state,
    };
  const hasContext =
    prior?.targets.length ||
    messages.some(
      ({ role, content }) =>
        role === 'user' && matchOgabasseyPhoneModels(content).length > 0
    );
  if (!hasContext && !input.legacyFallback) return null;
  if (
    hasContext &&
    !latestModels.length &&
    !localBudget.price &&
    withoutBudgetRemoval === latest.content &&
    !hasPhoneShoppingFollowUp(latest.content)
  )
    return null;
  const previousQuestion = messages
    .slice(0, -1)
    .findLast(
      ({ role, content }) => role === 'user' && !isPhoneShoppingRetry(content)
    )?.content;
  const explanationPlan =
    prior && budgetChange === undefined
      ? planShoppingExplanation(latest.content, previousQuestion, prior)
      : null;
  const lookupPlan =
    prior &&
    budgetChange === undefined &&
    !latestModels.length &&
    rechecksCurrentPhoneChoice(latest.content)
      ? planShoppingFallback(latest.content, prior, previousQuestion)
      : null;
  const paidBudget = Boolean(
    hasContext &&
      !lookupPlan &&
      (await admitPaidPhoneShopping(tenant.merchantId))
  );
  if (signal.aborted || (explanationPlan && !paidBudget)) return null;
  const selectedPlan = explanationPlan ?? lookupPlan;
  const providerPlan =
    paidBudget && !selectedPlan
      ? await planShoppingTurn({
          currency: tenant.currencyCode,
          messages,
          prior,
          signal,
          timeoutMs: Math.min(
            4800,
            Math.max(0, input.deadlineMs - Date.now() - 5000)
          ),
        })
      : null;
  const plan =
    selectedPlan ??
    providerPlan ??
    (prior && !latestModels.length
      ? planShoppingFallback(latest.content, prior, previousQuestion)
      : null);
  const historyIntent = plan
    ? (resolvePhoneIntent(messages) ?? undefined)
    : undefined;
  const transcriptBudget =
    !prior && !localBudget.price && historyIntent?.inheritedRequests.length
      ? resolveConversationBudgetLimit(messages, tenant.currencyCode, 'phone')
      : undefined;
  const validatedPlan =
    plan &&
    preserveShoppingBudgets(
      plan,
      latest.content,
      tenant.currencyCode,
      localBudget.price,
      prior,
      transcriptBudget
    );
  const grounded =
    validatedPlan &&
    groundPhoneShoppingPlan({
      latest: latest.content,
      plan: validatedPlan,
      prior,
      historyIntent: prior ? undefined : historyIntent,
    });
  if (plan && !validatedPlan) return null;
  const plannedIntent = grounded
    ? compileShoppingIntent(
        grounded,
        tenant.currencyCode,
        prior,
        latest.content,
        historyIntent?.inheritedRequests
      )
    : null;
  if (grounded && !plannedIntent) return null;
  if (
    !plannedIntent &&
    !latestModels.length &&
    prior?.targets.some((target) => target.unverifiedRequirements)
  ) {
    return {
      reply: {
        events: [],
        text: 'I couldn’t verify the requirements for that phone. Which model and options should I check?',
      },
      state: prior,
    };
  }
  if (!plannedIntent && !input.legacyFallback && paidBudget) return null;
  if (
    !paidBudget &&
    getOgabasseyPhoneSpecTopic(latest.content) &&
    !requestsPhoneListingFacts(latest.content) &&
    !prior?.budget &&
    !resolveConversationBudgetLimit(messages, tenant.currencyCode, 'phone')
  )
    return null;
  const reply = await answerPhoneShopping({
    messages,
    currency: tenant.currencyCode,
    ...(plannedIntent ? { plannedIntent } : {}),
    search: async (query, maxPrice) =>
      (
        await handleSearchProducts(
          { query, ...(maxPrice === undefined ? {} : { maxPrice }) },
          tenant,
          signal,
          'ranked-option-price'
        )
      ).products,
    findProduct: (productId) =>
      handleGetProductDetails({ productId }, tenant, signal),
    inspect: async (slug) => {
      if (signal.aborted) return null;
      const client = createPublicClient({
        clientInfo: 'baci-chat-phone-facts',
        // The snapshot reader retries transient failures. Bound each fetch
        // while keeping the parent deadline across both attempts.
        timeoutMs: 2500,
        signal,
      });
      const snapshot = await readStorefrontPdpCoreSnapshot(client, {
        merchantId: tenant.merchantId,
        productSlug: slug,
      });
      if (snapshot.status !== 'found' || snapshot.value.kind !== 'product')
        return null;
      const result = projectChatwootProductCard({
        currency: tenant.currencyCode,
        merchantId: tenant.merchantId,
        product: snapshot.value.product,
        requestedSlug: slug,
        ...(UUID_PATTERN.test(slug) ? { allowIdRoute: true } : {}),
      });
      if (result.ok) {
        const managed = isProductStockManaged(snapshot.value.product);
        return {
          ...result.product,
          inventory: {
            managed,
            quantity:
              managed && !result.product.variants.length
                ? parentEffectiveStock(snapshot.value.product)
                : null,
          },
        };
      }
      return result.code === 'unsupported_condition_offers'
        ? result.code
        : null;
    },
    recommend: paidBudget
      ? (evidence) =>
          rankPhoneSpecs(
            evidence,
            signal,
            Math.min(2000, input.deadlineMs - Date.now() - 250)
          )
      : undefined,
    research: paidBudget
      ? (product, topic) =>
          researchEkaetteProductSpecs({
            model: OGABASSEY_OPENAI_MODEL_ID,
            product,
            topic,
            abortSignal: AbortSignal.any([signal, AbortSignal.timeout(6000)]),
          })
      : undefined,
  });
  if (!reply) return null;
  const state =
    attachShoppingProductIds(plannedIntent, reply) ??
    buildCatalogShoppingState(
      messages,
      tenant.currencyCode,
      reply.events,
      reply.targetProductIds
    );
  if (battery) reply.text += `\n\n${battery.text}`;
  return { reply, state };
}
