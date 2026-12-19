import {
  appendStorefrontChatCardContext,
  retainStorefrontShoppingRationale,
  storefrontChatCardContext,
  storefrontConversation,
} from '@baci/shared/storefront';
import { getChatDisplayProducts } from './get-chat-display-products';
import type { ChatMessage } from './types';

// Both assistant recall and human handover need the same offer identity.
// The server resolves all price, availability and option facts again.
function cardReferences(events: NonNullable<ChatMessage['events']>) {
  return getChatDisplayProducts(events).map(({ id, name, selection }) => ({
    id,
    name,
    ...(selection?.variant_id ? { variantId: selection.variant_id } : {}),
  }));
}
export function chatRequestHistory(
  history: ChatMessage[],
  messageText: string
) {
  const { maxMessageLength } = storefrontChatCardContext;
  const { previous, transcript } = storefrontConversation(
    history,
    (message) => message.id.startsWith('error-'),
    (message) => !!message.events?.length
  );
  const requestBody = {
    messages: [
      ...transcript
        .filter(
          (m) => m.text && m.id !== 'welcome' && !m.id.startsWith('error-')
        )
        .slice(-49)
        .map((m) => ({
          role: m.role === 'model' ? 'assistant' : 'user',
          content:
            m.role === 'model'
              ? appendStorefrontChatCardContext(
                  m.shoppingState || m.events?.length
                    ? retainStorefrontShoppingRationale(m.text) ||
                        'Catalog options were shown.'
                    : m.text,
                  [cardReferences(m.events ?? [])].filter(
                    (group) => group.length
                  )
                )
              : m.text.slice(0, maxMessageLength),
        })),
      { role: 'user', content: messageText.slice(0, maxMessageLength) },
    ],
  };

  return { requestBody, previous: previous?.shoppingState };
}
export function supportHistory(history: ChatMessage[], messageText: string) {
  const { transcript } = storefrontConversation(
    history,
    () => false,
    () => false
  );
  return [
    ...transcript
      .filter(
        (m) =>
          !m.supportOnly &&
          m.text &&
          m.id !== 'welcome' &&
          !m.id.startsWith('error-')
      )
      .map((m) => ({
        role: m.role === 'model' ? 'assistant' : 'user',
        content: m.events?.length
          ? appendStorefrontChatCardContext(m.text, [cardReferences(m.events)])
          : m.text.slice(0, 10000),
      })),
    { role: 'user', content: messageText.slice(0, 10000) },
  ];
}
