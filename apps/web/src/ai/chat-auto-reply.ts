import 'server-only';

import { stripSantaActions } from '@baci/shared/lib';
import { stepCountIs } from 'ai';
import {
  buildChatAutoReplyPrompt,
  CHAT_AUTO_REPLY_SYSTEM_PROMPT,
  CHAT_PAY_SMALL_SMALL_GUIDANCE,
  type ChatAutoReplyTurn,
  formatChatAutoReplyProducts,
} from '@/ai/chat-auto-reply-prompt';
import { answerSantaWish } from '@/ai/chat-auto-reply-santa';
import { CHAT_AUTO_REPLY_SANTA_ADDENDUM } from '@/ai/chat-auto-reply-santa-prompt';
import {
  buildShoppingAutoReplyOutcome,
  extractCheckoutNameReply,
  withLookupDeadline,
} from '@/ai/chat-auto-reply-shopping';
import { handleSearchProducts } from '@/ai/chat-catalog-handlers';
import { searchChatCatalogWithFallback } from '@/ai/chat-catalog-query';
import { santaWishOutcome } from '@/ai/chat-santa-wish-outcome';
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
import {
  type AgenticChatTenant,
  resolveAgenticChatTenant,
} from '@/lib/agentic/agentic-chat-tenant';
import { loadChatwootMerchantCurrency } from '@/lib/chatwoot/merchant-currency';
import type { ChatwootProductCard } from '@/lib/chatwoot/product-card-projection';
import { isSantaModeActive } from '@/lib/chatwoot/santa-mode';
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
  ekaetteSpecTopics,
} from '@/schemas/chat-auto-reply';
import type { ChatSantaOffer } from '@/schemas/chat-santa-offer';

const OVERALL_TIMEOUT_MS = 20_000;
const MAX_AGENT_STEPS = 4;

export type ChatAutoReplyProduct = {
  name: string;
  slug: string;
  imageUrl?: string;
  productPath?: string;
  brand?: string;
  priceLabel?: string;
  highlight?: string;
  currency?: string;
  initialProduct?: ChatwootProductCard;
  storefrontOnly?: boolean;
};

const WIDGET_CART_GUIDANCE = `When the shopper clearly wants to buy an item or add it to their cart, use intent "add_to_cart", even if they also mention how they want to pay. Include "cartProductQuery" with the full product model (for example, "iPhone 13") using the shopper's current message and the product they were just discussing. Resolve short references like "the 13" from conversation context. If several products could match, ask which one and omit cartProductQuery. The store uses this field to find the product and show the cart action. Set "cartAdd" to true for a clear shopping commitment such as choosing to take an item, asking to put it in the basket, or accepting an offer to add it. Interpret meaning in context, including typos, shorthand and Nigerian English. Treat a missing variant as a separate question from deciding whether the shopper wants the item added: set cartAdd true for a clear commitment even when some catalog options are missing, and include only the choices actually made. Payment questions, browsing, comparing, quoted examples, and requests with an unaccepted condition are not cart instructions. Include "cartOptions" as an array of {axis,value} for options the shopper actually chose (storage, color, condition, or another catalog option). Use standard spelling (blue, used, 128GB), never assume a missing choice. If they explicitly leave it to you or options are unclear, leave it for them to choose. Do not claim that you added anything. For general shopping requests, you may set "catalogCategory" to smartphones, laptops or tablets. Set "orderHelp": true and needsHuman: false when a shopper simply wants to find or check their own existing order. A secure order view handles the lookup. Keep payment problems and disputes with a person. Set "checkoutHelp": true and needsHuman: false when the shopper wants to check out or continue to their Pay Small Small application for an item they have already added. A general question about payment or a request to add an item is not a checkout start. Suggest "add_to_cart" only when a recent single product card is the clear subject and an offer to help would be useful. Never promise a payment plan.`;

const WIDGET_SHOPPING_GUIDANCE = `For a purely technical question about a catalog product, either call lookupManufacturerSpecs or set researchTopic to one of: ${ekaetteSpecTopics.join(', ')}. If the shopper also asks about price, stock, payment, or anything about a store transaction, omit researchTopic and answer the store question (you may still call lookupManufacturerSpecs for verified spec comparisons). For product recommendations, details, and comparisons, include a productSlugs array (up to three) in your JSON. Use only the exact slugs listed in the catalog or returned by searchCatalog for the items you actually recommend or compare. If more results were requested than the catalog contains, say how many matched. Suggest up to two useful follow-up actions in the optional suggestions array. Use browse_phones for someone interested in phones, compare_products after presenting multiple products, pay_small_small when it helps with a purchase, and repair_quote only for a repair question. Omit suggestions when there is no useful next action. Order actions are added by the storefront. Do not request order identifiers or personal information in chat.`;

// The schema type depends on the mode, so the intent is compared as text.
const isWishIntent = (intent: string | undefined) => intent === 'wish';

/** A failed wish falls back to the normal answer, which never offers a deal. */
async function answerSantaWishSafely(
  tenant: AgenticChatTenant,
  input: {
    conversationId: number;
    question: string;
    history: readonly ChatAutoReplyTurn[];
    deadlineMs?: number;
  }
) {
  try {
    return await answerSantaWish({ tenant, ...input });
  } catch {
    console.error('[chat-auto-reply] santa wish failed', {
      conversationId: input.conversationId,
    });
    return null;
  }
}

export type ChatAutoReplyResult =
  | {
      ok: true;
      reply: ChatAutoReply;
      santaOffers?: ChatSantaOffer[];
      cards?: ChatAutoReplyProduct[];
      comparisonCard?: ChatComparisonCard;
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
  try {
    // The catalog search is bound to one configured store. For any other
    // store (or none) the assistant has no catalog to ground on, and "no
    // matching products" would be a false claim: hand over instead.
    const tenant = await withLookupDeadline(resolveAgenticChatTenant());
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
        overallTimeoutMs: OVERALL_TIMEOUT_MS,
      });
      if (
        'checkoutName' in extracted ||
        /name\s+and\s+surname/i.test(lastAssistantTurn.content)
      ) {
        return extracted;
      }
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
    const question = sanitizePromptInput(
      input.question,
      CHAT_AUTO_REPLY_MAX_QUESTION_LENGTH
    ).value;
    // Santa also needs in-chat add to cart: never grant a price nobody can use.
    const santa =
      checkoutEnabled &&
      isSantaModeActive({
        merchantId: input.merchantId,
        santaTenantMerchantId: tenant.merchantId,
      });
    const namedProduct = shoppingEnabled
      ? findNamedEkaetteProduct(question, search.products)
      : undefined;
    const canGuidePaySmallSmall =
      currency?.currency === 'NGN' &&
      checkoutEnabled &&
      (isStaging ||
        (await isChatOxygenMerchantAvailable(
          createAnonClient(),
          input.merchantId
        )));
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
      system: [
        CHAT_AUTO_REPLY_SYSTEM_PROMPT,
        ...(santa ? [CHAT_AUTO_REPLY_SANTA_ADDENDUM.trim()] : []),
        ...(shoppingEnabled ? [WIDGET_SHOPPING_GUIDANCE] : []),
        ...(checkoutEnabled ? [WIDGET_CART_GUIDANCE] : []),
        ...(canGuidePaySmallSmall ? [CHAT_PAY_SMALL_SMALL_GUIDANCE] : []),
      ].join('\n\n'),
      messages: [
        ...input.history.map((turn) => ({
          role: turn.role,
          content: sanitizePromptInput(
            turn.content,
            CHAT_AUTO_REPLY_MAX_QUESTION_LENGTH
          ).value,
        })),
        {
          role: 'user' as const,
          content: buildChatAutoReplyPrompt({
            question,
            products,
          }),
        },
      ],
      tools,
      stopWhen: stepCountIs(MAX_AGENT_STEPS),
      prepareStep: ({ stepNumber }) =>
        stepNumber >= MAX_AGENT_STEPS - 1 ? { toolChoice: 'none' } : undefined,
      maxOutputTokens: 1000,
      overallTimeoutMs: OVERALL_TIMEOUT_MS,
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
        deadlineMs: startedAt + 24_000,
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
