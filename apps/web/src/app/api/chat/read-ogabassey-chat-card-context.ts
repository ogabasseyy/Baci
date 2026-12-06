import { storefrontChatCardContext } from '@baci/shared/storefront';

type CardReference = { id: string; name: string };

function isCardReference(value: unknown): value is CardReference {
  return (
    typeof value === 'object' &&
    value !== null &&
    'id' in value &&
    typeof value.id === 'string' &&
    'name' in value &&
    typeof value.name === 'string'
  );
}

export function readOgabasseyChatCardContext(content: string) {
  const { prefix, maxMessageLength } = storefrontChatCardContext;
  const marker = content.lastIndexOf(prefix);
  if (marker < 0 || content.length > maxMessageLength) return null;
  try {
    const groups: unknown = JSON.parse(content.slice(marker + prefix.length));
    if (!Array.isArray(groups) || !groups.every(Array.isArray)) return null;
    const cards: unknown[] = groups.flat();
    if (!cards.length || !cards.every(isCardReference)) return null;
    return { text: content.slice(0, marker), cards };
  } catch {
    return null;
  }
}
