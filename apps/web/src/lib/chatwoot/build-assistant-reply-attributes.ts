import type { ChatAutoReplyResult } from '@/ai/chat-auto-reply';
import { CHAT_SANTA_OFFERS_KEY } from '@/schemas/chat-santa-offer';

export function buildAssistantReplyAttributes(
  result: Extract<ChatAutoReplyResult, { ok: true }>
) {
  if (
    !result.santaOffers?.length &&
    !result.shoppingState &&
    !result.checkoutNameRequested
  )
    return undefined;
  return {
    ...(result.checkoutNameRequested ? { ekaette_checkout_step: 'name' } : {}),
    ...(result.santaOffers?.length
      ? { [CHAT_SANTA_OFFERS_KEY]: result.santaOffers }
      : {}),
    ...(result.shoppingState
      ? { ekaette_shopping_state: result.shoppingState }
      : {}),
  };
}
