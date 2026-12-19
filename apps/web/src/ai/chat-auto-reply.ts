import {
  privateAdvice,
  withAdvice,
  withPrivateInterpretation,
} from '@/lib/ekaette-shopping/private-interpretation';
import { canInterpret } from '@/lib/ekaette-shopping/public-shopping-scope';
import 'server-only';

import { stripSantaActions } from '@baci/shared/lib';
import { stepCountIs } from 'ai';
import {
  buildChatAutoReplyMessages,
  buildChatAutoReplySystemPrompt,
  type ChatAutoReplyTurn,
  formatChatAutoReplyProducts,
} from '@/ai/chat-auto-reply-prompt';
import { buildShoppingAutoReplyOutcome } from '@/ai/chat-auto-reply-shopping';
import { handleSearchProducts } from '@/ai/chat-catalog-handlers';
import { searchChatCatalogWithFallback } from '@/ai/chat-catalog-query';
import {
  answerSantaWishSafely,
  santaWishOutcome,
} from '@/ai/chat-santa-wish-outcome';
import { createChatAutoReplyBudget } from '@/ai/create-chat-auto-reply-budget';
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
import { catalogOnlyReply } from '@/lib/ekaette-shopping/catalog-only-reply';
import { prepareChatwootQuestion } from '@/lib/ekaette-shopping/prepare-chatwoot-question';
import { tryChatwootPhoneShopping } from '@/lib/ekaette-shopping/try-chatwoot-phone-shopping';
import { isChatOxygenMerchantAvailable } from '@/lib/payments/oxygen/chat-availability';
import { createAnonClient } from '@/lib/supabase/anon';
import {
  CHAT_AUTO_REPLY_MAX_QUESTION_LENGTH,
  CHAT_AUTO_REPLY_MIN_CONFIDENCE,
  type ChatAutoReply,
  chatAutoReplySantaSchema,
  chatAutoReplySchema,
} from '@/schemas/chat-auto-reply';
import type { ChatAutoReplyResult } from './types/chat-auto-reply-result';

const MAX_AGENT_STEPS = 4;

export type { ChatAutoReplyProduct } from './chat-auto-reply-product';
export type { ChatAutoReplyResult } from './types/chat-auto-reply-result';

// The schema type depends on the mode, so the intent is compared as text.
const isWishIntent = (intent: string | undefined) => intent === 'wish';

/** Drafts the assistant's answer to one customer message under per-chat/store rate limits. */
export function generateChatAutoReply(
  input: Parameters<typeof respondToTurn>[0]
): Promise<ChatAutoReplyResult> {
  return withPrivateInterpretation(() => respondToTurn(input));
}
async function respondToTurn(input: {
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

  const budget = createChatAutoReplyBudget(input.deadlineMs);
  try {
    const tenant = await budget.lookup(resolveAgenticChatTenant());
    if (!tenant?.merchantSlug || tenant.merchantId !== input.merchantId) {
      return await catalogOnlyReply(input, budget);
    }
    const isStaging = isOxygenStorefrontStagingEnabled();
    const checkoutEnabled =
      process.env.EKAETTE_CHATWOOT_CHECKOUT_ENABLED === 'true';
    const shoppingEnabled = isStaging || checkoutEnabled;
    const openAIProvider = getOgabasseyPreferredProviders().find((provider) =>
      provider.name.startsWith('openai:')
    );
    // Eligibility belongs to the original channel event. Preparing a
    // checkout interruption may remove the preceding prompt from history.
    const channelAllowsInterpretation = canInterpret([
      ...input.history,
      { role: 'user', content: input.question },
    ]);
    const formReply =
      input.history.findLast((turn) => turn.role === 'assistant')
        ?.checkoutNameRequested === true;
    const prepared = await prepareChatwootQuestion(
      { ...input, currencyCode: tenant.currencyCode },
      checkoutEnabled,
      openAIProvider,
      budget.generationTime()
    );
    if ('ok' in prepared) return prepared;
    const { shoppingQuestion, history } = prepared;
    // Santa also needs in-chat add to cart: never grant a price nobody can use.
    const santa =
      checkoutEnabled &&
      isSantaModeActive({
        merchantId: input.merchantId,
        santaTenantMerchantId: tenant.merchantId,
      });
    let support = false;
    if (!formReply) {
      const phone = await tryChatwootPhoneShopping({
        channelAllowsInterpretation:
          !prepared.receiptOnly && channelAllowsInterpretation,
        conversationId: input.conversationId,
        tenant,
        history,
        question: shoppingQuestion,
        deadlineMs: budget.phoneDeadline,
        viewOnly: !shoppingEnabled,
        checkoutEnabled,
        onDecision: (intent) => {
          support = intent === 'support';
        },
      });
      if (phone) {
        return phone.ok && phone.cards?.length
          ? { ...phone, storeSlug: tenant.merchantSlug }
          : phone;
      }
    }
    if (prepared.receiptOnly || !openAIProvider)
      return { ok: false, reason: 'unavailable' };
    // A failed or stalled search throws: an outage must never reach the model
    // as "no matching products", so the caller hands over instead.
    const [search, currency] = await budget.lookup(
      Promise.all([
        support
          ? Promise.resolve({ products: [] })
          : searchChatCatalogWithFallback({
              question: shoppingQuestion,
              history,
              search: (query) => handleSearchProducts({ query }),
            }),
        loadChatwootMerchantCurrency(input.merchantId),
      ])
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
    const advice =
      !channelAllowsInterpretation || formReply || support || santa
        ? undefined
        : await privateAdvice(
            tenant.merchantId,
            [...history, { role: 'user', content: shoppingQuestion }],
            AbortSignal.timeout(Math.max(1, budget.generationTime()))
          );
    if (advice?.action === 'handoff')
      return {
        ok: true,
        reply: { reply: '', needsHuman: true, confidence: 1 },
      };
    const question = sanitizePromptInput(
      withAdvice([{ role: 'user', content: shoppingQuestion }], advice)[0]
        .content,
      CHAT_AUTO_REPLY_MAX_QUESTION_LENGTH
    ).value;
    const namedProduct = shoppingEnabled
      ? findNamedEkaetteProduct(question, search.products)
      : undefined;
    const canGuidePaySmallSmall =
      currency?.currency === 'NGN' &&
      checkoutEnabled &&
      (isStaging ||
        (await budget.lookup(
          isChatOxygenMerchantAvailable(createAnonClient(), input.merchantId)
        )));
    const generationBudget = budget.generationTime();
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
        history,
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
        question: shoppingQuestion,
        deadlineMs: budget.wishDeadline,
      });
      if (wish) return santaWishOutcome(object, wish, tenant.merchantSlug);
    }
    const researchTopic = object.researchTopic;
    if (
      shoppingEnabled &&
      namedProduct &&
      object.intent === 'details' &&
      !object.needsHuman &&
      researchTopic &&
      collector.specHighlights.length === 0
    ) {
      const spec = await budget
        .request((abortSignal) =>
          researchEkaetteProductSpecs({
            model: modelId,
            topic: researchTopic,
            product: namedProduct,
            abortSignal,
          })
        )
        .catch(() => null);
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
    const outcome = await buildShoppingAutoReplyOutcome({
      object,
      search,
      namedProduct,
      merchantSlug: tenant.merchantSlug,
      currency: currency?.currency,
      history,
      shoppingEnabled,
      checkoutEnabled,
      canGuidePaySmallSmall,
      toolCollector: collector,
      searchCatalog: (params) =>
        budget.request((signal) =>
          handleSearchProducts(params, tenant, signal)
        ),
    });
    return outcome.cards?.length
      ? { ...outcome, storeSlug: tenant.merchantSlug }
      : outcome;
  } catch {
    console.error('[chat-auto-reply] model failed', {
      merchantId: input.merchantId,
      conversationId: input.conversationId,
    });
    return { ok: false, reason: 'unavailable' };
  }
}
