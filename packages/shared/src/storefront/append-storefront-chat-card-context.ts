import { storefrontChatCardContext } from './storefront-chat-card-context';

export function appendStorefrontChatCardContext(
  text: string,
  cardGroups: { id: string; name: string }[][]
): string {
  const { prefix, maxMessageLength } = storefrontChatCardContext;
  const cards = cardGroups.map((group) => [...group]);
  let serialized = JSON.stringify(cards);
  while (cards.length && prefix.length + serialized.length > maxMessageLength) {
    cards[cards.length - 1].pop();
    if (!cards[cards.length - 1].length) cards.pop();
    serialized = JSON.stringify(cards);
  }
  if (!cards.length) return text.slice(0, maxMessageLength);
  const context = prefix + serialized;
  return text.slice(0, maxMessageLength - context.length) + context;
}
