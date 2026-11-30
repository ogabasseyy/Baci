import 'server-only';

import { postAssistantMessage } from './chat-auto-reply-client';
import { getChatAutoReplyBinding } from './chat-auto-reply-config';

export const SANTA_PRICE_NOTICES = {
  not_applied:
    "Santa's price wasn't applied to that add. It covers one item that isn't already in your cart: remove it from your cart, then add it again from Santa's card.",
  unchecked:
    "I couldn't check Santa's price just now, so that item went in at the normal price. If Santa offered you a price on it, remove it from your cart and add it again from Santa's card.",
  no_longer_holds:
    "Santa's price on that item no longer holds, so it was added at the current price. You can remove it, or make a new wish.",
  not_permitted:
    "Santa's price couldn't be applied to this cart, so that item went in at the normal price. Reply here if you'd like help from our team.",
} as const;

export type SantaPriceMiss = keyof typeof SANTA_PRICE_NOTICES;

/**
 * An item added without the price Santa promised is never left unexplained:
 * the shopper is told in the same chat. Best effort, and never fails the add.
 */
export async function tellShopperSantaPriceWasNotApplied(input: {
  merchantId: string;
  conversationId: number;
  reason: SantaPriceMiss;
}): Promise<void> {
  try {
    const binding = getChatAutoReplyBinding(input.merchantId);
    if (!binding) return;
    const sent = await postAssistantMessage(binding, {
      conversationId: input.conversationId,
      content: SANTA_PRICE_NOTICES[input.reason],
    });
    if (!sent) throw new Error('refused');
  } catch {
    console.error('[santa-cart-price] notice not sent', {
      conversationId: input.conversationId,
    });
  }
}
