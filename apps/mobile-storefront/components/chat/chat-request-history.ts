import {
  appendStorefrontChatCardContext,
  isStorefrontShoppingAcknowledgement,
  retainStorefrontShoppingRationale,
  storefrontChatCardContext,
} from '@baci/shared/storefront';
import { getChatDisplayProducts } from './get-chat-display-products';
import type { ChatMessage } from './types';
export function chatRequestHistory(
  history: ChatMessage[],
  messageText: string
) {
  const { maxMessageLength } = storefrontChatCardContext;
  const requestBody = {
    messages: [
      ...history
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
                  [
                    getChatDisplayProducts(m.events ?? []).map(
                      ({ id, name }) => ({ id, name })
                    ),
                  ].filter((group) => group.length)
                )
              : m.text.slice(0, maxMessageLength),
        })),
      { role: 'user', content: messageText.slice(0, maxMessageLength) },
    ],
  };

  const previous = history.findLast((message, index) => {
    if (message.role !== 'model') return false;
    // A catalog outage can still acknowledge an updated selection.
    if (message.shoppingState) return true;
    if (message.id.startsWith('error-')) return false;
    const preceding = history[index - 1];
    return Boolean(
      message.events?.length ||
        preceding?.role !== 'user' ||
        !isStorefrontShoppingAcknowledgement(preceding.text)
    );
  })?.shoppingState;

  return { requestBody, previous };
}
export function supportHistory(history: ChatMessage[], messageText: string) {
  return [
    ...history
      .filter((m) => m.text && m.id !== 'welcome' && !m.id.startsWith('error-'))
      .map((m) => ({
        role: m.role === 'model' ? 'assistant' : 'user',
        content: m.events?.length
          ? appendStorefrontChatCardContext(m.text, [
              getChatDisplayProducts(m.events).map(({ id, name }) => ({
                id,
                name,
              })),
            ])
          : m.text.slice(0, 10000),
      })),
    { role: 'user', content: messageText.slice(0, 10000) },
  ];
}
