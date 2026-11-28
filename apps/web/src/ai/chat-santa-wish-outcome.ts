import 'server-only';

import {
  CHAT_AUTO_REPLY_MAX_LENGTH,
  type ChatAutoReply,
} from '@/schemas/chat-auto-reply';
import type { ChatSantaOffer } from '@/schemas/chat-santa-offer';
import type { ChatAutoReplyProduct } from './chat-auto-reply';

/** Only a slug the widget's product card accepts can carry an add button. */
const CARD_SLUG = /^[a-z0-9_]+(?:-[a-z0-9_]+)*$/i;

function money(amount: number, currency: string): string {
  return new Intl.NumberFormat('en-NG', {
    style: 'currency',
    currency,
    maximumFractionDigits: 2,
    minimumFractionDigits: 0,
  }).format(amount);
}

/** The first grant per product, matching the one the cart will apply. */
function onePerProduct(offers: readonly ChatSantaOffer[]): ChatSantaOffer[] {
  const bySlug = new Map<string, ChatSantaOffer>();
  for (const offer of offers) {
    if (CARD_SLUG.test(offer.slug) && !bySlug.has(offer.slug)) {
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
  wish: { reply: string; offers: ChatSantaOffer[] }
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
        "Tap Options on the card below, then Add to cart. Your cart will show Santa's price for one.",
      ].join('\n')
    : '';
  const reply = footer
    ? `${wish.reply.slice(0, Math.max(0, CHAT_AUTO_REPLY_MAX_LENGTH - footer.length - 2)).trimEnd()}\n\n${footer}`.trim()
    : wish.reply;
  const cards: ChatAutoReplyProduct[] = shown.map((offer) => ({
    name: offer.name,
    slug: offer.slug,
    currency: offer.currency,
  }));
  return {
    ok: true as const,
    reply: { ...object, reply: reply.slice(0, CHAT_AUTO_REPLY_MAX_LENGTH) },
    santaOffers: wish.offers,
    ...(cards.length ? { cards } : {}),
  };
}
