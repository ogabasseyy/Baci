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
import { getStorefrontProductHref } from '@/lib/storefront-product-href';
import { orchestrateShoppingTurn } from './orchestrate-shopping-turn';
import { rechecksCurrentPhoneChoice } from './rechecks-current-phone-choice';

export async function tryChatwootPhoneShopping(input: {
  tenant: AgenticChatTenant;
  history: readonly ChatAutoReplyTurn[];
  question: string;
  deadlineMs: number;
  viewOnly?: boolean;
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
  const prior = history.findLast((turn, index) => {
    if (turn.role !== 'assistant') return false;
    if (turn.shoppingState) return true;
    if (turn.productCard) return false;
    const preceding = history[index - 1];
    return (
      preceding?.role !== 'user' ||
      !isStorefrontShoppingAcknowledgement(preceding.content)
    );
  })?.shoppingState;
  const failure: ChatAutoReplyResult | null =
    prior?.targets.length && rechecksCurrentPhoneChoice(input.question)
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
    turn = await orchestrateShoppingTurn({
      tenant: input.tenant,
      messages,
      deadlineMs: input.deadlineMs,
      signal,
      prior,
      conversationId: input.conversationId,
      checkpoint: prior?.checkpoint,
    });
  } catch {
    return failure;
  }
  if (!turn) return signal.aborted ? failure : null;
  if (turn.reply.catalogChecked === false) {
    return failure
      ? { ...failure, shoppingState: turn.state ?? prior }
      : { ok: false, reason: 'unavailable' };
  }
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
      reply: formatEkaetteReplyText(turn.reply.text),
      confidence: 0.9,
      needsHuman: false,
      intent: cards.length > 1 ? 'recommend' : 'details',
    },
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
