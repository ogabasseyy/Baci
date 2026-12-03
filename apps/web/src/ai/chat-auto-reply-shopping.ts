import 'server-only';

import { requiresProductSelection } from '@baci/shared/lib';
import { withCartLimit, withNarrowDownNudge } from '@/ai/chat-auto-reply-nudge';
import type { ChatAutoReplyTurn } from '@/ai/chat-auto-reply-prompt';
import { handleSearchProducts } from '@/ai/chat-catalog-handlers';
import type { ChatProductResult } from '@/ai/chat-product-result';
import type { EkaetteToolCollector } from '@/ai/ekaette-chatwoot-tools';
import { findNamedEkaetteProduct } from '@/ai/ekaette-product-research';
import { generateObjectWithChain } from '@/ai/generate-object-with-chain';
import { sanitizePromptInput } from '@/ai/provider';
import {
  buildOgabasseyOpenAIProviderOptions,
  type getOgabasseyPreferredProviders,
} from '@/app/api/chat/ogabassey-model-providers';
import {
  CHAT_AUTO_REPLY_MAX_QUESTION_LENGTH,
  CHAT_AUTO_REPLY_MIN_CONFIDENCE,
  type ChatAutoReply,
  type ChatComparisonCard,
  type ChatDeliveryQuote,
  type ChatSpecHighlight,
  type ChatSuggestion,
  checkoutNameDecisionSchema,
} from '@/schemas/chat-auto-reply';
import type { ChatAutoReplyProduct } from './chat-auto-reply';
import {
  buildComparisonCard,
  enrichChatAutoReplyCard,
} from './chat-auto-reply-rich-cards';
import { resolveShoppingReply } from './chat-auto-reply-shopping-copy';
import { projectChatProductCard } from './project-chat-product-card';

const CART_ACTION_MIN_CONFIDENCE = 0.85;
export const LOOKUP_DEADLINE_MS = 10_000;

type OpenAIProvider = ReturnType<typeof getOgabasseyPreferredProviders>[number];

export function withLookupDeadline<T>(
  promise: Promise<T>,
  ms = LOOKUP_DEADLINE_MS
): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error('Lookup timed out')), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

export async function extractCheckoutNameReply(input: {
  openAIProvider: OpenAIProvider;
  question: string;
  overallTimeoutMs: number;
}) {
  const { object } = await generateObjectWithChain({
    chain: [input.openAIProvider],
    providerOptions: {
      openai: buildOgabasseyOpenAIProviderOptions({
        promptCacheKey: 'ekaette:chatwoot-checkout-name:v1',
      }),
    },
    schema: checkoutNameDecisionSchema,
    system:
      'The assistant just asked the shopper for the first and last name for their new checkout. Extract only the name the shopper wants on this order from their response, regardless of how they say it. Return JSON {"checkoutName":{"firstName":"...", "lastName":"..."}} if both parts are explicitly provided, or {"checkoutName":null} if either part is missing, unclear, or the customer did not supply a checkout name. Never guess.',
    messages: [
      {
        role: 'user',
        content: sanitizePromptInput(
          input.question,
          CHAT_AUTO_REPLY_MAX_QUESTION_LENGTH
        ).value,
      },
    ],
    maxOutputTokens: 120,
    overallTimeoutMs: input.overallTimeoutMs,
  });
  return {
    ok: true as const,
    ...(object.checkoutName
      ? { checkoutName: object.checkoutName }
      : { suggestions: ['review_checkout'] as ChatSuggestion[] }),
    reply: {
      reply: object.checkoutName
        ? 'Thanks. I’ve added your name to the checkout here.'
        : 'Please, what’s your name and surname?',
      confidence: 1,
      needsHuman: false,
    },
  };
}

export async function buildShoppingAutoReplyOutcome(input: {
  object: ChatAutoReply;
  search: { products: readonly ChatProductResult[] };
  namedProduct?: ChatProductResult;
  merchantSlug: string;
  currency?: string;
  history: readonly ChatAutoReplyTurn[];
  shoppingEnabled: boolean;
  checkoutEnabled: boolean;
  canGuidePaySmallSmall: boolean;
  toolCollector?: EkaetteToolCollector;
}): Promise<{
  ok: true;
  reply: ChatAutoReply;
  cards?: ChatAutoReplyProduct[];
  comparisonCard?: ChatComparisonCard;
  specHighlights?: ChatSpecHighlight[];
  deliveryQuote?: ChatDeliveryQuote;
  cartAction?: {
    slug: string;
    options: { axis: string; value: string }[];
  };
  suggestions?: ChatSuggestion[];
}> {
  const {
    object,
    search,
    namedProduct,
    merchantSlug,
    currency,
    history,
    shoppingEnabled,
    checkoutEnabled,
    canGuidePaySmallSmall,
    toolCollector,
  } = input;

  const isFirstTurn = !history.some((turn) => turn.role === 'assistant');
  const discoveredList = toolCollector
    ? [...toolCollector.discoveredProducts.values()]
    : [];
  const allKnownProducts =
    discoveredList.length > 0 ? discoveredList : search.products;
  const inspectedProducts = toolCollector?.inspectedProducts;
  const specHighlights = toolCollector?.specHighlights ?? [];
  const deliveryQuote = toolCollector?.deliveryQuote ?? undefined;

  if (checkoutEnabled && object.checkoutHelp && !object.needsHuman) {
    return {
      ok: true,
      reply: {
        ...object,
        reply: resolveShoppingReply({
          aiReply: object.reply,
          kind: 'checkout_help',
          isFirstTurn,
        }),
      },
      suggestions: ['review_checkout'],
    };
  }
  if (checkoutEnabled && object.orderHelp && !object.needsHuman) {
    return {
      ok: true,
      reply: {
        ...object,
        reply: resolveShoppingReply({
          aiReply: object.reply,
          kind: 'order_help',
          isFirstTurn,
        }),
      },
      suggestions: ['orders'],
    };
  }
  if (
    checkoutEnabled &&
    object.intent === 'add_to_cart' &&
    !object.needsHuman &&
    object.confidence >= CHAT_AUTO_REPLY_MIN_CONFIDENCE
  ) {
    const query = object.cartProductQuery;
    const initialProduct = query
      ? findNamedEkaetteProduct(query, allKnownProducts)
      : undefined;
    const fallbackProduct =
      query && !initialProduct
        ? findNamedEkaetteProduct(
            query,
            (await withLookupDeadline(handleSearchProducts({ query }))).products
          )
        : undefined;
    const product = initialProduct ?? fallbackProduct;
    const foundAfterGeneration = Boolean(fallbackProduct);
    const projectedCard =
      product && currency
        ? projectChatProductCard(product, merchantSlug, currency)
        : null;
    const card = projectedCard
      ? enrichChatAutoReplyCard(
          projectedCard,
          inspectedProducts?.get(projectedCard.slug.toLowerCase())
        )
      : null;
    const needsOptionsFirst =
      Boolean(product && requiresProductSelection(product)) &&
      (object.cartOptions?.length ?? 0) === 0;
    const cartAction =
      object.cartAdd &&
      object.confidence >= CART_ACTION_MIN_CONFIDENCE &&
      card &&
      !card.storefrontOnly &&
      !needsOptionsFirst
        ? { slug: card.slug, options: object.cartOptions ?? [] }
        : undefined;
    const kind = cartAction
      ? 'cart_action'
      : card
        ? card.storefrontOnly
          ? 'storefront_only'
          : 'choose_options'
        : 'missing_model';
    return {
      ok: true,
      reply: {
        ...object,
        reply: resolveShoppingReply({
          aiReply: object.reply,
          kind,
          isFirstTurn,
          productName: card?.name,
          forceFallback: foundAfterGeneration,
        }),
      },
      ...(card ? { cards: [card] } : {}),
      ...(cartAction ? { cartAction } : {}),
      ...(specHighlights.length ? { specHighlights } : {}),
      ...(deliveryQuote ? { deliveryQuote } : {}),
    };
  }

  const canShowCards =
    shoppingEnabled &&
    !object.needsHuman &&
    object.intent &&
    object.intent !== 'other';
  const recommended =
    object.intent === 'discover' || object.intent === 'recommend';
  const catalog =
    shoppingEnabled &&
    recommended &&
    object.catalogCategory &&
    !allKnownProducts.some(
      (product) => product.category?.toLowerCase() === object.catalogCategory
    )
      ? await withLookupDeadline(
          handleSearchProducts({ query: '', category: object.catalogCategory })
        )
      : search;
  const listedProducts = new Map<string, ChatProductResult>();
  for (const item of catalog.products.slice(0, 5)) {
    if (item.slug) listedProducts.set(item.slug, item);
  }
  for (const item of discoveredList) {
    if (item.slug && !listedProducts.has(item.slug)) {
      listedProducts.set(item.slug, item);
    }
  }
  const canSelectSlugs = recommended || object.intent === 'details';
  const selected =
    canSelectSlugs && object.productSlugs?.length
      ? [...new Set(object.productSlugs)].flatMap((slug) => {
          const item = listedProducts.get(slug);
          return item ? [item] : [];
        })
      : [];
  const picks = selected.length
    ? selected
    : namedProduct
      ? [namedProduct]
      : catalog !== search
        ? catalog.products.slice(0, 3)
        : [];
  const cards =
    canShowCards && currency
      ? picks.flatMap((item) => {
          const card = projectChatProductCard(item, merchantSlug, currency);
          return card
            ? [
                enrichChatAutoReplyCard(
                  card,
                  inspectedProducts?.get(card.slug.toLowerCase())
                ),
              ]
            : [];
        })
      : [];
  const catalogBySlug = new Map(
    [...listedProducts.entries()].map(([slug, item]) => [
      slug.toLowerCase(),
      item,
    ])
  );
  const comparisonCard =
    cards.length >= 2
      ? buildComparisonCard({
          cards,
          inspectedProducts,
          catalogProducts: catalogBySlug,
          specHighlights,
        })
      : undefined;
  const draft =
    cards.some((card) => !card.storefrontOnly) &&
    object.intent === 'add_to_cart'
      ? {
          ...object,
          reply: resolveShoppingReply({
            aiReply: object.reply,
            kind: 'choose_options',
            isFirstTurn,
            productName: cards[0]?.name,
          }),
        }
      : withCartLimit(object);
  const shopping = recommended || cards.length > 0;
  const recentCard = history.slice(-4).findLast((turn) => turn.productCard);
  const suggestions =
    shoppingEnabled && !object.needsHuman
      ? [...new Set(object.suggestions)].filter((suggestion) => {
          switch (suggestion) {
            case 'browse_phones':
              return recommended && cards.length === 0;
            case 'compare_products':
              return cards.length > 1;
            case 'pay_small_small':
              return canGuidePaySmallSmall && shopping;
            case 'add_to_cart':
              return (
                checkoutEnabled &&
                cards.length === 0 &&
                !!recentCard &&
                new Set(recentCard.content.split('\n').filter(Boolean)).size ===
                  1
              );
            case 'orders':
              return false;
            case 'repair_quote':
              return checkoutEnabled;
            default:
              return false;
          }
        })
      : [];
  const productCount = Math.max(catalog.products.length, discoveredList.length);
  return {
    ok: true,
    ...(suggestions.length ? { suggestions: suggestions.slice(0, 2) } : {}),
    reply: withNarrowDownNudge(draft, productCount),
    ...(cards.length ? { cards } : {}),
    ...(comparisonCard ? { comparisonCard } : {}),
    ...(specHighlights.length ? { specHighlights } : {}),
    ...(deliveryQuote ? { deliveryQuote } : {}),
  };
}
