import 'server-only';

import type { ChatAutoReplyTurn } from '@/ai/chat-auto-reply-prompt';
import { answerSantaWish } from '@/ai/chat-auto-reply-santa';
import type { AgenticChatTenant } from '@/lib/agentic/agentic-chat-tenant';
import {
  CHAT_AUTO_REPLY_MAX_LENGTH,
  type ChatAutoReply,
} from '@/schemas/chat-auto-reply';
import type { ChatSantaOffer } from '@/schemas/chat-santa-offer';
import type { ChatAutoReplyProduct } from './chat-auto-reply';

function money(amount: number, currency: string): string {
  return new Intl.NumberFormat('en-NG', {
    style: 'currency',
    currency,
    maximumFractionDigits: 2,
    minimumFractionDigits: 0,
  }).format(amount);
}

/** A failed wish falls back to the normal answer, which never offers a deal. */
export async function answerSantaWishSafely(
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

/** The best grant per product, which is the one the cart add charges. */
function onePerProduct(offers: readonly ChatSantaOffer[]): ChatSantaOffer[] {
  const bySlug = new Map<string, ChatSantaOffer>();
  for (const offer of offers) {
    const kept = bySlug.get(offer.slug);
    if (!kept || offer.grantedPrice < kept.grantedPrice) {
      bySlug.set(offer.slug, offer);
    }
  }
  return [...bySlug.values()];
}

/**
 * A granted wish as the shopper sees it: Santa's words, the verified price in
 * the store's own wording, and the ordinary product card whose "Add to cart"
 * the shopper uses. The cart applies Santa's price when that add lands.
 */
export function santaWishOutcome(
  object: ChatAutoReply,
  wish: { reply: string; offers: ChatSantaOffer[] },
  storeSlug: string
) {
  const shown = onePerProduct(wish.offers);
  const priced = shown.filter(
    (offer) => offer.grantedPrice < offer.catalogPrice
  );
  const footer = priced.length
    ? [
        ...priced.map(
          (offer) =>
            `Santa's price for ${offer.name}: ${money(offer.grantedPrice, offer.currency)} (usual ${money(offer.catalogPrice, offer.currency)}).`
        ),
        "Tap Options on the card below, then Add to cart within 24 hours. Santa's price covers one unit per cart. Make sure the item isn't already in your cart. If it is, remove it first.",
      ].join('\n')
    : '';
  const reply = footer
    ? `${wish.reply.slice(0, Math.max(0, CHAT_AUTO_REPLY_MAX_LENGTH - footer.length - 2)).trimEnd()}\n\n${footer}`.trim()
    : wish.reply;
  const cards: ChatAutoReplyProduct[] = shown.map((offer) => ({
    name: offer.name,
    slug: offer.slug,
    currency: offer.currency,
    storeSlug,
  }));
  return {
    ok: true as const,
    reply: { ...object, reply: reply.slice(0, CHAT_AUTO_REPLY_MAX_LENGTH) },
    santaOffers: wish.offers,
    ...(cards.length ? { cards, storeSlug } : {}),
  };
}
