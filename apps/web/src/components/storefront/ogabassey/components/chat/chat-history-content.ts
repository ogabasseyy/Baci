import { appendStorefrontChatCardContext } from '@baci/shared/storefront';
import { storefrontAgentUiContract } from '@/schemas/storefront-agent-ui-contract';
import type { ChatMessage } from './types';

/** Product references are conversation context, never current catalog authority. */
export function chatHistoryContent(message: ChatMessage): string {
  if (message.role !== 'model') return message.text;
  if (message.directChoice)
    return appendStorefrontChatCardContext(message.text, [
      [message.directChoice],
    ]);
  const cards = (message.uiEvents ?? [])
    .slice(0, storefrontAgentUiContract.maxEvents)
    .flatMap((event) => {
      const parsed = storefrontAgentUiContract.eventSchema.safeParse(event);
      return parsed.success
        ? [
            parsed.data.products.map(({ id, name, slug, selection }) => ({
              id,
              name,
              ...(slug ? { slug } : {}),
              ...(selection?.variant_id
                ? { variantId: selection.variant_id }
                : {}),
            })),
          ]
        : [];
    });
  return appendStorefrontChatCardContext(message.text, cards);
}
