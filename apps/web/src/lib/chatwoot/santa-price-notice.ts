import 'server-only';

import { postAssistantMessage } from './chat-auto-reply-client';
import { getChatAutoReplyBinding } from './chat-auto-reply-config';

export const SANTA_PRICE_NOT_APPLIED_NOTICE =
  "Santa's price wasn't applied to that add. It covers one item that isn't already in your cart: remove it from your cart, then add it again from Santa's card.";

/**
 * An item added without the price Santa promised is never left unexplained:
 * the shopper is told in the same chat. Best effort, and never fails the add.
 */
export async function tellShopperSantaPriceWasNotApplied(input: {
  merchantId: string;
  conversationId: number;
}): Promise<void> {
  try {
    const binding = getChatAutoReplyBinding(input.merchantId);
    if (!binding) return;
    const sent = await postAssistantMessage(binding, {
      conversationId: input.conversationId,
      content: SANTA_PRICE_NOT_APPLIED_NOTICE,
    });
    if (!sent) throw new Error('refused');
  } catch {
    console.error('[santa-cart-price] notice not sent', {
      conversationId: input.conversationId,
    });
  }
}
