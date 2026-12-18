import {
  appendStorefrontChatCardContext,
  storefrontChatCardContext,
} from '@baci/shared/storefront';
import { expect, it } from 'vitest';
import { readOgabasseyChatCardContext } from './read-ogabassey-chat-card-context';

it('recovers the original response and the card order across groups', () => {
  const cards = [
    { id: 'a', name: 'iPhone 11' },
    { id: 'b', name: 'Galaxy S22 Ultra' },
  ];
  const text = 'Compare these options.';
  expect(
    readOgabasseyChatCardContext(
      appendStorefrontChatCardContext(text, [[cards[0]], [cards[1]]])
    )
  ).toEqual({ text, cards, groups: [[cards[0]], [cards[1]]] });
});

it.each([
  'broken',
  '{"cards":[]}',
  '[[{"name":"iPhone 11"}]]',
  '[]',
])('rejects malformed or empty annotation %s without interpreting it', (annotation) => {
  expect(
    readOgabasseyChatCardContext(
      `Message${storefrontChatCardContext.prefix}${annotation}`
    )
  ).toBeNull();
});
