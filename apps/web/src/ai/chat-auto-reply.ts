import 'server-only';

import { stripSantaActions } from '@baci/shared/lib';
import { stepCountIs } from 'ai';
import {
  buildChatAutoReplyMessages,
  buildChatAutoReplySystemPrompt,
  type ChatAutoReplyTurn,
  formatChatAutoReplyProducts,
} from '@/ai/chat-auto-reply-prompt';
import {
  buildShoppingAutoReplyOutcome,
  extractCheckoutNameReply,
  LOOKUP_DEADLINE_MS,
  withLookupDeadline,
} from '@/ai/chat-auto-reply-shopping';
import { handleSearchProducts } from '@/ai/chat-catalog-handlers';
import { searchChatCatalogWithFallback } from '@/ai/chat-catalog-query';
import {
  answerSantaWishSafely,
  santaWishOutcome,
} from '@/ai/chat-santa-wish-outcome';
import { createEkaetteChatwootTools } from '@/ai/ekaette-chatwoot-tools';
import {
  findNamedEkaetteProduct,
  researchEkaetteProductSpecs,
} from '@/ai/ekaette-product-research';
import { generateObjectWithChain } from '@/ai/generate-object-with-chain';
import {
  AI_RATE_LIMITS,
  checkRateLimit,
  sanitizePromptInput,
} from '@/ai/provider';
import {
  buildOgabasseyOpenAIProviderOptions,
  getOgabasseyPreferredProviders,
} from '@/app/api/chat/ogabassey-model-providers';
import { isOxygenStorefrontStagingEnabled } from '@/config/oxygen-storefront-staging';
import { resolveAgenticChatTenant } from '@/lib/agentic/agentic-chat-tenant';
import { loadChatwootMerchantCurrency } from '@/lib/chatwoot/merchant-currency';
import { isSantaModeActive } from '@/lib/chatwoot/santa-mode';
import { tryChatwootPhoneShopping } from '@/lib/ekaette-shopping/try-chatwoot-phone-shopping';
import { isChatOxygenMerchantAvailable } from '@/lib/payments/oxygen/chat-availability';
import { createAnonClient } from '@/lib/supabase/anon';
import {
  CHAT_AUTO_REPLY_MAX_QUESTION_LENGTH,
  CHAT_AUTO_REPLY_MIN_CONFIDENCE,
  type ChatAutoReply,
  type ChatComparisonCard,
  type ChatDeliveryQuote,
  type ChatSpecHighlight,
  type ChatSuggestion,
  chatAutoReplySantaSchema,
  chatAutoReplySchema,
  type checkoutNameSchema,
} from '@/schemas/chat-auto-reply';
import type { ChatSantaOffer } from '@/schemas/chat-santa-offer';
import type { ShoppingState } from '@/schemas/ekaette-shopping-state';
import type { ChatAutoReplyProduct } from './chat-auto-reply-product';

const OVERALL_TIMEOUT_MS = 20_000;
const MAX_AGENT_STEPS = 4;

export type { ChatAutoReplyProduct } from './chat-auto-reply-product';

// The schema type depends on the mode, so the intent is compared as text.
const isWishIntent = (intent: string | undefined) => intent === 'wish';

export type ChatAutoReplyResult =
  | {
      ok: true;
      reply: ChatAutoReply;
      santaOffers?: ChatSantaOffer[];
      cards?: ChatAutoReplyProduct[];
      comparisonCard?: ChatComparisonCard;
      shoppingState?: ShoppingState;
      specHighlights?: ChatSpecHighlight[];
      deliveryQuote?: ChatDeliveryQuote;
      suggestions?: ChatSuggestion[];
      checkoutName?: ReturnType<typeof checkoutNameSchema.parse>;
      cartAction?: {
        slug: string;
        options: NonNullable<ChatAutoReply['cartOptions']>;
      };
    }
  | { ok: false; reason: 'rate_limited' | 'unavailable' };

/** Drafts the assistant's answer to one customer message under per-chat/store rate limits. */
export async function generateChatAutoReply(input: {
  merchantId: string;
  conversationId: number;
  question: string;
  history: readonly ChatAutoReplyTurn[];
  deadlineMs?: number;
}): Promise<ChatAutoReplyResult> {
  // Check per-conversation before per-merchant so one chat cannot drain store quota.
  const perConversation = checkRateLimit(
    `chat-auto-reply:conversation:${input.merchantId}:${input.conversationId}`,
    AI_RATE_LIMITS.chatAutoReplyConversation
  );
  const perMerchant = perConversation.allowed
    ? checkRateLimit(
        `chat-auto-reply:merchant:${input.merchantId}`,
        AI_RATE_LIMITS.chatAutoReplyMerchant
      )
    : null;
  if (!perConversation.allowed || !perMerchant?.allowed) {
    return { ok: false, reason: 'rate_limited' };
  }

  const startedAt = Date.now();
  const deadline = input.deadlineMs ?? startedAt + 30_000;
  const timeLeft = () => Math.max(0, deadline - Date.now());
  const lookupTime = () => Math.min(LOOKUP_DEADLINE_MS, timeLeft());
  const generationTime = () => Math.min(OVERALL_TIMEOUT_MS, timeLeft());
  try {
    // The catalog search is bound to one configured store. For any other
    // store (or none) the assistant has no catalog to ground on, and "no
    // matching products" would be a false claim: hand over instead.
    const tenant = await withLookupDeadline(
      resolveAgenticChatTenant(),
      lookupTime()
    );
    if (tenant?.merchantId !== input.merchantId) {
      return { ok: false, reason: 'unavailable' };
    }
    const isStaging = isOxygenStorefrontStagingEnabled();
    const checkoutEnabled =
      process.env.EKAETTE_CHATWOOT_CHECKOUT_ENABLED === 'true';
    const shoppingEnabled = isStaging || checkoutEnabled;
    const lastAssistantTurn = input.history.findLast(
      (turn) => turn.role === 'assistant'
    );
    const awaitingCheckoutName =
      checkoutEnabled && lastAssistantTurn?.checkoutNameRequested === true;
    const openAIProvider = getOgabasseyPreferredProviders().find((provider) =>
      provider.name.startsWith('openai:')
    );
    if (!openAIProvider) {
      return { ok: false, reason: 'unavailable' };
    }
    if (awaitingCheckoutName) {
      const extracted = await extractCheckoutNameReply({
        openAIProvider,
        question: input.question,
        overallTimeoutMs: generationTime(),
      });
      if (
        'checkoutName' in extracted ||
        /name\s+and\s+surname/i.test(lastAssistantTurn.content)
      ) {
        return extracted;
      }
    }
    // Santa also needs in-chat add to cart: never grant a price nobody can use.
    const santa =
      checkoutEnabled &&
      isSantaModeActive({
        merchantId: input.merchantId,
        santaTenantMerchantId: tenant.merchantId,
      });
    if (shoppingEnabled && !santa) {
      const phone = await tryChatwootPhoneShopping({
        tenant,
        history: input.history,
        question: input.question,
        deadlineMs: Math.min(deadline, startedAt + 10_500),
      });
      if (phone) return phone;
    }
    // A failed or stalled search throws: an outage must never reach the model
    // as "no matching products", so the caller hands over instead.
    const [search, currency] = await withLookupDeadline(
      Promise.all([
        searchChatCatalogWithFallback({
          question: input.question,
          history: input.history,
          search: (query) => handleSearchProducts({ query }),
        }),
        loadChatwootMerchantCurrency(input.merchantId),
      ]),
      lookupTime()
    );
    // Prices without a currency are ambiguous: never show them.
    if (search.products.length > 0 && !currency?.currency) {
      return { ok: false, reason: 'unavailable' };
    }
    const products = formatChatAutoReplyProducts(
      search.products,
      currency?.currency ?? '',
      shoppingEnabled
    ).trim();
    const question = sanitizePromptInput(
      input.question,
      CHAT_AUTO_REPLY_MAX_QUESTION_LENGTH
    ).value;
    const namedProduct = shoppingEnabled
      ? findNamedEkaetteProduct(question, search.products)
      : undefined;
    const canGuidePaySmallSmall =
      currency?.currency === 'NGN' &&
      checkoutEnabled &&
      (isStaging ||
        (await withLookupDeadline(
          isChatOxygenMerchantAvailable(createAnonClient(), input.merchantId),
          lookupTime()
        )));
    const generationBudget = generationTime();
    if (generationBudget <= 0) return { ok: false, reason: 'unavailable' };
    const modelId = openAIProvider.name.slice('openai:'.length);
    const { tools, collector } = createEkaetteChatwootTools({
      merchantId: input.merchantId,
      currency: currency?.currency ?? '',
      modelId,
      shoppingEnabled,
      initialProducts: search.products,
    });
    const { object: generated } = await generateObjectWithChain({
      chain: [openAIProvider],
      providerOptions: {
        openai: buildOgabasseyOpenAIProviderOptions({
          promptCacheKey: `ekaette:chatwoot:v1:${input.merchantId}`,
        }),
      },
      schema: santa ? chatAutoReplySantaSchema : chatAutoReplySchema,
      system: buildChatAutoReplySystemPrompt({
        santa,
        shoppingEnabled,
        checkoutEnabled,
        canGuidePaySmallSmall,
      }),
      messages: buildChatAutoReplyMessages({
        history: input.history,
        question,
        products,
      }),
      tools,
      stopWhen: stepCountIs(MAX_AGENT_STEPS),
      prepareStep: ({ stepNumber }) =>
        stepNumber >= MAX_AGENT_STEPS - 1 ? { toolChoice: 'none' } : undefined,
      maxOutputTokens: 1000,
      overallTimeoutMs: generationBudget,
      validate: (parsed) =>
        !parsed.needsHuman && parsed.reply.length === 0
          ? 'empty reply without handover'
          : null,
    });
    const isWish = santa && isWishIntent(generated.intent);
    const object: ChatAutoReply = {
      ...generated,
      reply: santa ? stripSantaActions(generated.reply) : generated.reply,
      intent: isWishIntent(generated.intent) ? undefined : generated.intent,
    };
    if (
      isWish &&
      !object.needsHuman &&
      object.confidence >= CHAT_AUTO_REPLY_MIN_CONFIDENCE
    ) {
      const wish = await answerSantaWishSafely(tenant, {
        ...input,
        deadlineMs: Math.min(deadline, startedAt + 24_000),
      });
      if (wish) return santaWishOutcome(object, wish);
    }
    if (
      shoppingEnabled &&
      namedProduct &&
      object.intent === 'details' &&
      !object.needsHuman &&
      object.researchTopic &&
      collector.specHighlights.length === 0
    ) {
      const spec = await researchEkaetteProductSpecs({
        model: modelId,
        topic: object.researchTopic,
        product: namedProduct,
      });
      if (spec) {
        return {
          ok: true,
          reply: {
            reply: `${spec.summary}\nSource: ${spec.source}`,
            confidence: 0.9,
            needsHuman: false,
            intent: 'details',
          },
          specHighlights: [spec],
        };
      }
    }
    return await buildShoppingAutoReplyOutcome({
      object,
      search,
      namedProduct,
      merchantSlug: tenant.merchantSlug ?? '',
      currency: currency?.currency,
      history: input.history,
      shoppingEnabled,
      checkoutEnabled,
      canGuidePaySmallSmall,
      toolCollector: collector,
    });
  } catch {
    console.error('[chat-auto-reply] model failed', {
      merchantId: input.merchantId,
      conversationId: input.conversationId,
    });
    return { ok: false, reason: 'unavailable' };
  }
}
