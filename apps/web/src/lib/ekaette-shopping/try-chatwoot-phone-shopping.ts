import { merchantShopping } from './merchant-shopping';
import { tryMerchantListingTurn } from './try-merchant-listing-turn';
import 'server-only';

import { requiresProductSelection } from '@baci/shared/lib';
import {
  formatEkaetteReplyText,
  isStorefrontShoppingAcknowledgement,
} from '@baci/shared/storefront';
import type { ChatAutoReplyResult } from '@/ai/chat-auto-reply';
import type { ChatAutoReplyTurn } from '@/ai/chat-auto-reply-prompt';
import { INLINE_CHECKOUT_GUIDANCE } from '@/ai/chat-auto-reply-shopping-copy';
import { getOgabasseyShoppingHistory } from '@/app/api/chat/get-ogabassey-shopping-history';
import type { AgenticChatTenant } from '@/lib/agentic/agentic-chat-tenant';
import { formatCurrency } from '@/lib/currency';
import { orchestrateEkaetteTurn } from '@/lib/ekaette-shopping/orchestrate-ekaette-turn';
import { getStorefrontProductHref } from '@/lib/storefront-product-href';
import type { orchestrateShoppingTurn } from './orchestrate-shopping-turn';
import { pendingContact } from './pending-contact';
import { canInterpret } from './public-shopping-scope';
import { rechecksCurrentPhoneChoice } from './rechecks-current-phone-choice';
import { shoppingTurnContext } from './shopping-turn-context';

export async function tryChatwootPhoneShopping(input: {
  tenant: AgenticChatTenant;
  history: readonly ChatAutoReplyTurn[];
  channelAllowsInterpretation?: boolean;
  question: string;
  deadlineMs: number;
  viewOnly?: boolean;
  checkoutEnabled?: boolean;
  onDecision?: Parameters<typeof orchestrateShoppingTurn>[0]['onDecision'];
  conversationId?: number;
}): Promise<ChatAutoReplyResult | null> {
  if (pendingContact(input.history)) return null;
  const left = input.deadlineMs - Date.now();
  if (left <= 0) return null;
  const cardBoundary = input.history.findLastIndex(
    (turn) =>
      turn.role === 'assistant' &&
      turn.productCard &&
      !turn.shoppingState &&
      turn.content.trim()
  );
  const hint = input.history[0]?.continuityHint ? input.history[0] : null;
  const messages = getOgabasseyShoppingHistory<ChatAutoReplyTurn>([
    ...input.history.slice(Math.max(cardBoundary + 1, hint ? 1 : 0)),
    { role: 'user', content: input.question },
  ]);
  // Only the current request's server hint is newer than the retained transcript.
  if (hint) messages.unshift(hint);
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
            needsHuman: true,
          },
          shoppingState: prior,
        }
      : null;
  const signal = AbortSignal.timeout(left);
  let turn: Awaited<ReturnType<typeof orchestrateShoppingTurn>>;
  try {
    if (input.channelAllowsInterpretation !== false) {
      turn =
        (await tryMerchantListingTurn({
          tenant: input.tenant,
          messages: [
            ...input.history,
            { role: 'user', content: input.question },
          ],
          conversationId: input.conversationId,
          checkpoint: prior?.checkpoint,
          signal,
        })) ?? null;
    } else turn = null;
    if (!turn && !merchantShopping(input.tenant)) return null;
    turn ??= await orchestrateEkaetteTurn({
      kind: 'chat',
      tenant: input.tenant,
      onDecision(intent) {
        recheck = intent === 'recheck';
        input.onDecision?.(intent);
      },
      messages,
      channelAllowsInterpretation:
        input.channelAllowsInterpretation !== false &&
        canInterpret([
          ...input.history,
          { role: 'user', content: input.question },
        ]),
      channelExchange: shoppingTurnContext([
        ...input.history,
        { role: 'user', content: input.question },
      ]).exchange,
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
  // Transfer one coherent snapshot. A checkpoint belongs only to the
  // state returned with it, never to an earlier configuration.
  if (
    turn.service === 'handoff' ||
    turn.reply.unavailable ||
    turn.reply.catalogChecked === false
  ) {
    const updated =
      turn.state && turn.checkpoint
        ? { ...turn.state, checkpoint: turn.checkpoint }
        : undefined;
    const failure = turn.reply.catalogChecked === false ? fallback() : null;
    if (failure)
      return { ...failure, shoppingState: updated ?? turn.state ?? prior };
    if (!updated && turn.service !== 'handoff')
      return { ok: false, reason: 'unavailable' };
    const retained = updated ?? (prior?.checkpoint ? prior : undefined);
    return {
      ok: true,
      reply: { reply: '', needsHuman: true, confidence: 1 },
      ...(retained ? { shoppingState: retained } : {}),
    };
  }
  const navigation =
    input.checkoutEnabled &&
    (turn.service === 'checkout' || turn.service === 'orders');
  const text =
    navigation && turn.service === 'checkout'
      ? INLINE_CHECKOUT_GUIDANCE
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
