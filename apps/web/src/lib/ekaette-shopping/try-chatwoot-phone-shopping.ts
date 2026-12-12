import type { getOgabasseyPreferredProviders } from '@/app/api/chat/ogabassey-model-providers';
import 'server-only';

import { requiresProductSelection } from '@baci/shared/lib';
import {
  formatEkaetteReplyText,
  isStorefrontShoppingAcknowledgement,
} from '@baci/shared/storefront';
import type { ChatAutoReplyResult } from '@/ai/chat-auto-reply';
import type { ChatAutoReplyTurn } from '@/ai/chat-auto-reply-prompt';
import { classifyOgabasseyChatTurn } from '@/app/api/chat/classify-ogabassey-chat-turn';
import { getOgabasseyShoppingHistory } from '@/app/api/chat/get-ogabassey-shopping-history';
import type { AgenticChatTenant } from '@/lib/agentic/agentic-chat-tenant';
import { formatCurrency } from '@/lib/currency';
import { orchestrateEkaetteTurn } from '@/lib/ekaette-shopping/orchestrate-ekaette-turn';
import { getStorefrontProductHref } from '@/lib/storefront-product-href';
import type { orchestrateShoppingTurn } from './orchestrate-shopping-turn';
import { rechecksCurrentPhoneChoice } from './rechecks-current-phone-choice';

export async function tryChatwootPhoneShopping(input: {
  tenant: AgenticChatTenant;
  history: readonly ChatAutoReplyTurn[];
  question: string;
  deadlineMs: number;
  viewOnly?: boolean;
  checkoutEnabled?: boolean;
  onDecision?: Parameters<typeof orchestrateShoppingTurn>[0]['onDecision'];
  conversationId?: number;
}): Promise<ChatAutoReplyResult | null> {
  if (input.tenant.merchantSlug !== 'ogabassey') return null;
  const previous = input.history.at(-1);
  if (previous && classifyOgabasseyChatTurn(previous).collectsContact)
    return null;
  const left = input.deadlineMs - Date.now();
  if (left <= 0) return null;
  const cardBoundary = input.history.findLastIndex(
    (turn) =>
      turn.role === 'assistant' &&
      turn.productCard &&
      !turn.shoppingState &&
      turn.content.trim()
  );
  const messages = getOgabasseyShoppingHistory<ChatAutoReplyTurn>([
    ...input.history.slice(cardBoundary + 1),
    { role: 'user', content: input.question },
  ]);
  const history = messages.slice(0, -1);
  const latestAssistant = input.history.at(-1);
  const resume =
    latestAssistant?.role === 'assistant' &&
    latestAssistant.shoppingState?.checkpoint
      ? latestAssistant.shoppingState
      : undefined;
  const prior =
    resume ??
    history.findLast((turn, index) => {
      if (turn.role !== 'assistant') return false;
      if (turn.shoppingState) return true;
      if (turn.productCard) return false;
      const preceding = history[index - 1];
      return (
        preceding?.role !== 'user' ||
        !isStorefrontShoppingAcknowledgement(preceding.content)
      );
    })?.shoppingState;
  let recheck = false;
  const fallback = (): Extract<ChatAutoReplyResult, { ok: true }> | null =>
    prior?.targets.length &&
    (recheck || rechecksCurrentPhoneChoice(input.question))
      ? {
          ok: true,
          reply: {
            reply:
              'I couldn’t check the price and stock just now. Say “try again” to recheck your selection.',
            confidence: 1,
            needsHuman: false,
          },
          shoppingState: prior,
        }
      : null;
  const signal = AbortSignal.timeout(left);
  let turn: Awaited<ReturnType<typeof orchestrateShoppingTurn>>;
  try {
    turn = await orchestrateEkaetteTurn({
      kind: 'chat',
      tenant: input.tenant,
      onDecision(intent) {
        recheck = intent === 'recheck';
        input.onDecision?.(intent);
      },
      messages,
      deadlineMs: input.deadlineMs,
      signal,
      prior,
      conversationId: input.conversationId,
      checkpoint: prior?.checkpoint,
    });
  } catch {
    return fallback();
  }
  if (!turn) return signal.aborted ? fallback() : null;
  if (turn.reply.catalogChecked === false) {
    const failure = fallback();
    return failure
      ? { ...failure, shoppingState: turn.state ?? prior }
      : { ok: false, reason: 'unavailable' };
  }
  if (turn.service === 'handoff')
    return { ok: true, reply: { reply: '', needsHuman: true, confidence: 1 } };
  const navigation =
    input.checkoutEnabled &&
    (turn.service === 'checkout' || turn.service === 'orders');
  const askName = navigation && turn.service === 'checkout';
  const text = askName
    ? 'Choose Review checkout to continue. What first and last name should I use for this order?'
    : turn.service === 'orders' && !navigation
      ? `${turn.reply.text}\n\nhttps://ogabassey.com/account/orders`
      : turn.reply.text;
  const cards = turn.reply.events
    .flatMap(({ products }) => products)
    .map((product) => {
      const price = formatCurrency(
        product.price,
        'NG',
        { minimumFractionDigits: 0, maximumFractionDigits: 2 },
        input.tenant.currencyCode
      );
      const options = requiresProductSelection({
        has_variants: product.hasVariants,
        has_condition_offers: product.hasConditionOffers,
        available_conditions: product.availableConditions,
        variant_model: product.variantModel,
      });
      return {
        name: product.name,
        slug: product.slug ?? product.id,
        imageUrl:
          product.imageUrl && /^https:\/\//i.test(product.imageUrl)
            ? product.imageUrl
            : undefined,
        storeSlug: input.tenant.merchantSlug,
        productPath: getStorefrontProductHref(
          {
            id: product.id,
            slug: product.slug ?? undefined,
            name: product.name,
            category: product.category,
          },
          `/${input.tenant.merchantSlug}`
        ),
        brand: product.brand ?? undefined,
        currency: input.tenant.currencyCode,
        priceLabel: options ? `From ${price}` : price,
        ...(input.viewOnly || !product.slug ? { storefrontOnly: true } : {}),
      };
    });
  return {
    ok: true,
    reply: {
      reply: formatEkaetteReplyText(text),
      confidence: 0.9,
      needsHuman: false,
      ...(turn.service
        ? {}
        : {
            intent:
              cards.length > 1 ? ('recommend' as const) : ('details' as const),
          }),
    },
    ...(askName ? { checkoutNameRequested: true as const } : {}),
    ...(navigation
      ? {
          suggestions: [
            turn.service === 'orders'
              ? ('orders' as const)
              : ('review_checkout' as const),
          ],
        }
      : {}),
    ...(cards.length ? { cards } : {}),
    ...(turn.state
      ? {
          shoppingState: turn.checkpoint
            ? { ...turn.state, checkpoint: turn.checkpoint }
            : turn.state,
        }
      : {}),
  };
}

export async function prepareChatwootQuestion(
  input: { question: string; history: readonly ChatAutoReplyTurn[] },
  checkoutEnabled: boolean,
  openAIProvider:
    | ReturnType<typeof getOgabasseyPreferredProviders>[number]
    | undefined,
  overallTimeoutMs: number
): Promise<
  | ChatAutoReplyResult
  | { shoppingQuestion: string; history: readonly ChatAutoReplyTurn[] }
> {
  const lastAssistantTurn = input.history.at(-1);
  const awaitingCheckoutName =
    lastAssistantTurn?.role === 'assistant' &&
    lastAssistantTurn.checkoutNameRequested === true;

  if (awaitingCheckoutName) {
    if (
      !openAIProvider ||
      !checkoutEnabled ||
      /@|(?:\d[\s().+-]*){7}/u.test(input.question)
    )
      return { ok: false, reason: 'unavailable' };
    const extracted = await orchestrateEkaetteTurn({
      kind: 'name',
      openAIProvider,
      question: input.question,
      overallTimeoutMs,
    });
    if (extracted)
      return lastAssistantTurn.shoppingState && !extracted.reply.needsHuman
        ? { ...extracted, shoppingState: lastAssistantTurn.shoppingState }
        : extracted;
  }
  // A pasted address is never part of a catalog query or a model prompt.
  const shoppingQuestion = input.question
    .split(/\s+/u)
    .filter((word) => !word.includes('@'))
    .join(' ')
    .trim();
  if (
    !shoppingQuestion ||
    classifyOgabasseyChatTurn({ role: 'user', content: shoppingQuestion })
      .currentPersonal ||
    (!awaitingCheckoutName &&
      lastAssistantTurn &&
      classifyOgabasseyChatTurn(lastAssistantTurn).collectsContact)
  )
    return { ok: false, reason: 'unavailable' };

  return {
    shoppingQuestion,
    history: awaitingCheckoutName
      ? [
          {
            role: 'assistant',
            content: '',
            shoppingState: lastAssistantTurn?.shoppingState,
          },
        ]
      : input.history,
  };
}
