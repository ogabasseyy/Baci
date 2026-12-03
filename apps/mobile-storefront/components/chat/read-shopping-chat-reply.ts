import {
  type StorefrontAgentUiEvent,
  storefrontAgentUiContract,
} from '@baci/shared/contracts/storefront-agent-ui';
import { z } from 'zod';
import { readChatResponseText } from './read-chat-response';

const shoppingReplyEnvelope = z.object({
  text: storefrontAgentUiContract.responseSchema.shape.text,
  version: z.unknown(),
  events: z.unknown(),
});

export async function readShoppingChatReply(response: {
  headers: Pick<Headers, 'get'>;
  text: () => Promise<string>;
}): Promise<{ text: string; events: StorefrontAgentUiEvent[] }> {
  const text = await readChatResponseText(response);
  const mediaType = response.headers
    .get('content-type')
    ?.split(';', 1)[0]
    .trim()
    .toLowerCase();
  if (mediaType !== storefrontAgentUiContract.mediaType)
    return { text, events: [] };
  const envelope = shoppingReplyEnvelope.parse(JSON.parse(text));
  if (envelope.version !== 1 || !Array.isArray(envelope.events)) {
    return { text: envelope.text, events: [] };
  }
  const events = envelope.events
    .slice(0, storefrontAgentUiContract.maxEvents)
    .flatMap((event: unknown) => {
      if (
        !event ||
        typeof event !== 'object' ||
        !('products' in event) ||
        !Array.isArray(event.products)
      )
        return [];
      const products = event.products
        .slice(0, storefrontAgentUiContract.maxProductsPerEvent)
        .flatMap((product: unknown) => {
          const parsed =
            storefrontAgentUiContract.productSchema.safeParse(product);
          return parsed.success ? [parsed.data] : [];
        });
      const parsed = storefrontAgentUiContract.eventSchema.safeParse({
        ...event,
        products,
      });
      return parsed.success ? [parsed.data] : [];
    });
  return { text: envelope.text, events };
}
