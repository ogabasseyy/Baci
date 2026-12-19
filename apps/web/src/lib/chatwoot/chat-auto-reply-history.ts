import 'server-only';

import type { ChatAutoReplyTurn } from '@/ai/chat-auto-reply-prompt';
import { classifyOgabasseyChatTurn } from '@/app/api/chat/classify-ogabassey-chat-turn';
import { CHAT_AUTO_REPLY_MAX_QUESTION_LENGTH } from '@/schemas/chat-auto-reply';
import type { ChatAutoReplyBinding } from './chat-auto-reply-config';
import { listMerchantInboxMessages } from './merchant-inbox-client';

const MAX_TURNS = 8;

/**
 * The recent exchange, oldest first, without the message being answered.
 * Return null on an unavailable history so the caller can hand over
 * without treating a reply to a checkout question as a new chat.
 */
export async function loadChatAutoReplyHistory(
  binding: ChatAutoReplyBinding,
  conversationId: number,
  currentMessageId: number
): Promise<ChatAutoReplyTurn[] | null> {
  const result = await listMerchantInboxMessages(binding, { conversationId });
  if (!result.ok) return null;
  const history: ChatAutoReplyTurn[] = [];
  let pendingContact: ChatAutoReplyTurn | undefined;
  // Keep collection state separate from the rolling transcript. A shopper
  // may send several corrections before the assistant can answer.
  for (const message of result.messages) {
    if (message.id === currentMessageId) break;
    const content = message.text.slice(0, CHAT_AUTO_REPLY_MAX_QUESTION_LENGTH);
    if (!content.trim()) continue;
    if (message.sender === 'customer') {
      if (pendingContact) continue;
      const turn = { role: 'user' as const, content };
      if (!classifyOgabasseyChatTurn(turn).currentPersonal) history.push(turn);
      continue;
    }
    // Never turn staff wording into assistant instructions.
    if (message.sender !== 'assistant') continue;
    const turn: ChatAutoReplyTurn = {
      role: 'assistant',
      content,
      ...(message.kind === 'product_card'
        ? { productCard: true as const }
        : {}),
      ...(message.shoppingState
        ? { shoppingState: message.shoppingState }
        : {}),
      ...(message.checkoutNameRequested
        ? { checkoutNameRequested: true as const }
        : {}),
    };
    pendingContact = classifyOgabasseyChatTurn(turn).collectsContact
      ? turn
      : undefined;
    if (!pendingContact) history.push(turn);
  }
  if (pendingContact) {
    // Typed steps need only the marker and shopping preferences. Legacy
    // prompts still need their text so the privacy guard can identify them.
    history.push(
      pendingContact.checkoutNameRequested
        ? { ...pendingContact, content: '' }
        : pendingContact
    );
  }
  return history.slice(-MAX_TURNS);
}

/**
 * True only when the message being answered is still the newest conversational
 * turn. Chatwoot can attach an automatic email prompt to the first message;
 * that system template does not replace the customer's turn. A newer message
 * from the customer, the assistant or staff still stops this reply.
 */
export async function isLatestChatMessage(
  binding: ChatAutoReplyBinding,
  conversationId: number,
  messageId: number
): Promise<boolean | null> {
  const result = await listMerchantInboxMessages(binding, { conversationId });
  if (!result.ok) return null;
  const latestQuestion = result.messages.findLast(
    (message) => message.sender === 'customer'
  );
  return latestQuestion?.id === messageId;
}
