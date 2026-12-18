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

function isCardGroup(value: unknown): value is CardReference[] {
  return Array.isArray(value) && value.every(isCardReference);
}

export function readOgabasseyChatCardContext(content: string) {
  const { prefix, maxMessageLength } = storefrontChatCardContext;
  const marker = content.lastIndexOf(prefix);
  if (marker < 0 || content.length > maxMessageLength) return null;
  try {
    const groups: unknown = JSON.parse(content.slice(marker + prefix.length));
    if (!Array.isArray(groups) || !groups.every(isCardGroup)) return null;
    const cards = groups.flat();
    if (!cards.length) return null;
    const focused = cards.filter((c) => 'focused' in c && c.focused === true);
    return {
      text: content.slice(0, marker),
      cards,
      groups,
      focus: focused.length === 1 ? focused[0] : undefined,
    };
  } catch {
    return null;
  }
}
