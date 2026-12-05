import { expect, it } from 'vitest';
import { appendStorefrontChatCardContext } from './append-storefront-chat-card-context';
import { storefrontChatCardContext } from './storefront-chat-card-context';

it('bounds the annotated turn without dropping the product references', () => {
  const { maxMessageLength, prefix } = storefrontChatCardContext;
  const cards = [[{ id: 'phone', name: 'iPhone 15' }]];
  const annotated = appendStorefrontChatCardContext(
    'x'.repeat(maxMessageLength + 1),
    cards
  );

  expect(annotated).toHaveLength(10000);
  expect(annotated.endsWith(prefix + JSON.stringify(cards))).toBe(true);
});
