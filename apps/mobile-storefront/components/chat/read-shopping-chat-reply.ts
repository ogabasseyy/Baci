import {
  type StorefrontAgentUiEvent,
  storefrontAgentUiContract,
} from '@baci/shared/contracts/storefront-agent-ui';
import { shoppingReplyEnvelope } from '@/schemas/shopping-reply-envelope';
import { readChatResponseText } from './read-chat-response';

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
  if (!text) return { text, events: [] };
  const versioned = mediaType === storefrontAgentUiContract.mediaType;
  const incompleteReply = {
    text: 'I received an incomplete reply. Please try again.',
    events: [],
  };
  const structured = text.startsWith('{') || text.startsWith('[');
  if (/^<(?:\/?[a-z][\w:-]*(?=[\s/>]|$)|!--|!doctype\b|\?xml\b)/i.test(text))
    return incompleteReply;
  if (!versioned && !structured && mediaType !== 'application/json') {
    return { text, events: [] };
  }
  let payload: unknown;
  try {
    payload = JSON.parse(text);
  } catch {
    // An intermediary can preserve the media type but replace the body.
    // Render readable plain text while keeping partial protocol JSON out of chat.
    if (structured) return incompleteReply;
    const readable =
      storefrontAgentUiContract.responseSchema.shape.text.safeParse(text);
    return readable.success
      ? { text: readable.data, events: [] }
      : incompleteReply;
  }
  const parsedEnvelope = shoppingReplyEnvelope.safeParse(payload);
  if (!parsedEnvelope.success) return incompleteReply;
  const envelope = parsedEnvelope.data;
  if (!versioned || envelope.version !== 1 || !Array.isArray(envelope.events)) {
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
