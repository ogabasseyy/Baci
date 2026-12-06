import { expect, it } from 'vitest';
import { appendStorefrontChatCardContext } from './append-storefront-chat-card-context';
import { storefrontChatCardContext } from './storefront-chat-card-context';

it('leaves empty card history as plain text and keeps ordered card groups', () => {
  const cards = [
    [{ id: '1', name: 'iPhone 11' }],
    [{ id: '2', name: 'iPhone 12' }],
  ];
  expect(appendStorefrontChatCardContext('Reply', [])).toBe('Reply');
  expect(appendStorefrontChatCardContext('Reply', cards)).toBe(
    `Reply${storefrontChatCardContext.prefix}${JSON.stringify(cards)}`
  );
});

it('drops oversized cards without altering the supplied groups', () => {
  const capacity = storefrontChatCardContext.maxMessageLength;
  const cards = [
    [
      { id: '1', name: 'iPhone 11' },
      { id: '2', name: 'x'.repeat(capacity) },
    ],
  ];
  const result = appendStorefrontChatCardContext('x'.repeat(capacity), cards);
  expect(result).toHaveLength(capacity);
  expect(result.endsWith('[[{"id":"1","name":"iPhone 11"}]]')).toBe(true);
  expect(cards[0]).toHaveLength(2);
});
