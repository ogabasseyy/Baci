import 'server-only';

import type { ChatAutoReplyTurn } from '@/ai/chat-auto-reply-prompt';
import { classifyOgabasseyChatTurn } from '@/app/api/chat/classify-ogabassey-chat-turn';
import { CHAT_AUTO_REPLY_MAX_QUESTION_LENGTH } from '@/schemas/chat-auto-reply';
import type { ChatAutoReplyBinding } from './chat-auto-reply-config';
import { listMerchantInboxMessages } from './merchant-inbox-client';

const MAX_TURNS = 8;

/**
 * The recent exchange, oldest first, without the message being answered.
 * Best effort: when it cannot be read the assistant answers from the single
 * message, and low confidence hands over to a person.
 */
export async function loadChatAutoReplyHistory(
  binding: ChatAutoReplyBinding,
  conversationId: number,
  currentMessageId: number
): Promise<ChatAutoReplyTurn[]> {
  const result = await listMerchantInboxMessages(binding, { conversationId });
  if (!result.ok) return [];
  return (
    result.messages
      .filter(
        (message) =>
          message.id !== currentMessageId &&
          message.text.trim() &&
          // A person's reply is not the assistant's: showing it as an
          // assistant turn would let the model imitate staff wording.
          (message.sender === 'customer' || message.sender === 'assistant')
      )
      .map<ChatAutoReplyTurn>((message) => ({
        role: message.sender === 'customer' ? 'user' : 'assistant',
        ...(message.sender === 'assistant' && message.kind === 'product_card'
          ? { productCard: true as const }
          : {}),
        ...(message.sender === 'assistant' && message.shoppingState
          ? { shoppingState: message.shoppingState }
          : {}),
        ...(message.checkoutNameRequested
          ? { checkoutNameRequested: true as const }
          : {}),
        content: message.text.slice(0, CHAT_AUTO_REPLY_MAX_QUESTION_LENGTH),
      }))
      // Apply this before truncation. Otherwise a prompt can fall outside
      // the window while its answer remains visible to catalog tools.
      .filter((turn, index, history) => {
        if (turn.role !== 'user')
          return !(
            classifyOgabasseyChatTurn(turn).collectsContact &&
            history[index + 1]?.role === 'user'
          );
        const previous = history[index - 1];
        return (
          !classifyOgabasseyChatTurn(turn).currentPersonal &&
          !(previous && classifyOgabasseyChatTurn(previous).collectsContact)
        );
      })
      .slice(-MAX_TURNS)
  );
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
