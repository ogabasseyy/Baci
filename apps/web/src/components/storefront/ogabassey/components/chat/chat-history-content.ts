import { appendStorefrontChatCardContext } from '@baci/shared/storefront';
import { storefrontAgentUiContract } from '@/schemas/storefront-agent-ui-contract';
import type { ChatMessage } from './types';

/** Product references are conversation context, never current catalog authority. */
export function chatHistoryContent(message: ChatMessage): string {
  if (message.role !== 'model') return message.text;
  const choice = message.directChoice && { ...message.directChoice, focused: true };
  let matched = false;
  const cards = (message.uiEvents ?? [])
    .slice(0, storefrontAgentUiContract.maxEvents)
    .flatMap((event) => {
      const parsed = storefrontAgentUiContract.eventSchema.safeParse(event);
      return parsed.success
        ? [
            parsed.data.products.map(({ id, name, slug, selection }) => {
              if (!matched && choice && choice.id === id && (!slug || choice.slug === slug)) {
                matched = true;
                return choice;
              }
              return {
                id,
                name,
                ...(slug ? { slug } : {}),
                ...(selection?.variant_id ? { variantId: selection.variant_id } : {}),
              };
            }),
          ]
        : [];
    });
  // A standalone selection from an earlier card has no UI event of its own.
  if (choice && !matched && !cards.length)
    return appendStorefrontChatCardContext(message.text, [[choice]]);
  return appendStorefrontChatCardContext(message.text, cards);
}
