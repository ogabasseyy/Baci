import {
  SANTA_WISH_OFFER_MEDIA_TYPE,
  type SantaWishOffer,
} from '@baci/shared/lib/santa-wish-offer';
import { requestChatReply } from './request-chat-reply';
import type { ChatMessage } from './types';

export async function request(
  tenant?: string,
  rich = false,
  messageText = 'How much is iPhone 11?',
  santaReply?: { reply: string; offers: SantaWishOffer[] },
  shopping?: {
    previous: string;
    next: string;
    interlude?: string;
    unavailable?: 'phone' | 'fast';
  }
) {
  const body = jest.fn(async () =>
    rich
      ? JSON.stringify({
          version: 1,
          text: 'Here is an iPhone — in stock.',
          events: [
            {
              type: 'present_products',
              intent: 'details',
              title: 'Phone',
              products: [
                {
                  id: 'iphone',
                  name: 'iPhone 11',
                  slug: 'iphone-11',
                  imageUrl: null,
                  category: 'Phones',
                  brand: 'Apple',
                  description: null,
                  hasVariants: true,
                  manageStock: true,
                  price: 250000,
                  stock: 3,
                },
              ],
            },
          ],
        })
      : santaReply
        ? JSON.stringify(santaReply)
        : 'Here is your price.'
  );
  const send = jest.fn().mockResolvedValue({
    ok: true,
    status: 200,
    text: body,
    headers: new Headers({
      ...(tenant ? { 'x-baci-santa-merchant-slug': tenant } : {}),
      ...(shopping ? { 'x-baci-shopping-state': shopping.next } : {}),
      ...(shopping?.unavailable === 'phone'
        ? { 'x-baci-chat-catalog': 'unavailable' }
        : {}),
      ...(shopping?.unavailable === 'fast'
        ? { 'x-baci-chat-fallback': 'catalog_unavailable' }
        : {}),
      ...(rich
        ? { 'Content-Type': 'application/vnd.baci.storefront-agent-ui+json' }
        : {}),
      ...(santaReply ? { 'Content-Type': SANTA_WISH_OFFER_MEDIA_TYPE } : {}),
    }),
  });
  global.fetch = send;
  let messages: ChatMessage[] = [];
  await requestChatReply({
    createMessageId: (prefix) => prefix,
    history: shopping
      ? [
          {
            id: 'last-reply',
            role: 'model',
            text: 'Store reply at ₦123,456.78',
            timestamp: new Date(),
            shoppingState: shopping.previous,
          },
          ...(shopping.interlude
            ? [
                {
                  id: 'interlude',
                  role: 'user' as const,
                  text: shopping.interlude,
                  timestamp: new Date(),
                },
                {
                  id: 'next-plain-reply',
                  role: 'model' as const,
                  text: 'Got it.',
                  timestamp: new Date(),
                },
              ]
            : []),
        ]
      : [],
    messageText,
    onReply: jest.fn(),
    santaMode: santaReply !== undefined,
    scrollToBottom: jest.fn(),
    setIsLoading: jest.fn(),
    setMessages: (update) => {
      messages = typeof update === 'function' ? update(messages) : update;
    },
  });
  return { body, messages, send };
}
