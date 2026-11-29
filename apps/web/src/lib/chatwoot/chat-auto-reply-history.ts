import 'server-only';

import type { ChatAutoReplyTurn } from '@/ai/chat-auto-reply-prompt';
import { CHAT_AUTO_REPLY_MAX_QUESTION_LENGTH } from '@/schemas/chat-auto-reply';
import type { ChatAutoReplyBinding } from './chat-auto-reply-config';
import { listMerchantInboxMessages } from './merchant-inbox-client';
import { MERCHANT_INBOX_MAX_TEXT_LENGTH } from './merchant-inbox-projection';

const MAX_TURNS = 8;

/**
 * The recent exchange, oldest first, without the message being answered, plus
 * every earlier shopper message on the page, whole, for Santa's money check.
 * `complete` is false when the chat could not be read, an older page exists, or
 * a message reached the read limit: Santa then passes the wish to a person.
 */
export async function loadChatAutoReplyHistoryWithStatus(
  binding: ChatAutoReplyBinding,
  conversationId: number,
  currentMessageId: number
): Promise<{
  turns: ChatAutoReplyTurn[];
  shopperMessages: string[];
  complete: boolean;
}> {
  const result = await listMerchantInboxMessages(binding, { conversationId });
  if (!result.ok) return { turns: [], shopperMessages: [], complete: false };
  const conversational = result.messages.filter(
    (message) =>
      message.id !== currentMessageId &&
      message.text.trim() &&
      // A person's reply is not the assistant's: showing it as an
      // assistant turn would let the model imitate staff wording.
      (message.sender === 'customer' || message.sender === 'assistant')
  );
  const turns = conversational.slice(-MAX_TURNS).map((message) => ({
    role:
      message.sender === 'customer'
        ? ('user' as const)
        : ('assistant' as const),
    ...(message.sender === 'assistant' && message.kind === 'product_card'
      ? { productCard: true as const }
      : {}),
    ...(message.checkoutNameRequested
      ? { checkoutNameRequested: true as const }
      : {}),
    content: message.text.slice(0, CHAT_AUTO_REPLY_MAX_QUESTION_LENGTH),
  }));
  const shopperMessages = conversational
    .filter((message) => message.sender === 'customer')
    .map((message) => message.text);
  return {
    turns,
    shopperMessages,
    complete:
      !result.hasOlder &&
      shopperMessages.every(
        (text) => text.length < MERCHANT_INBOX_MAX_TEXT_LENGTH
      ),
  };
}

/**
 * The recent exchange only. Best effort: when it cannot be read the assistant
 * answers from the single message, and low confidence hands over to a person.
 */
export async function loadChatAutoReplyHistory(
  binding: ChatAutoReplyBinding,
  conversationId: number,
  currentMessageId: number
): Promise<ChatAutoReplyTurn[]> {
  return (
    await loadChatAutoReplyHistoryWithStatus(
      binding,
      conversationId,
      currentMessageId
    )
  ).turns;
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
