import {
  type StorefrontAgentUiEvent,
  type StorefrontAgentUiProduct,
  storefrontAgentUiContract,
} from '@baci/shared/contracts/storefront-agent-ui';
import { createLogger } from '@/lib/logger';
import { shoppingReplyEnvelope } from '@/schemas/shopping-reply-envelope';
import { readChatResponseText } from './read-chat-response';

const MAX_SHOPPING_REPLY_LENGTH = 256_000;
const log = createLogger('ChatWidget');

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
  if (text.length > MAX_SHOPPING_REPLY_LENGTH) {
    log.warn('Shopping reply exceeded the body size limit', {
      length: text.length,
    });
    return incompleteReply;
  }
  const structured = text.startsWith('{') || text.startsWith('[');
  const errorDocument =
    mediaType === 'text/html' ||
    mediaType === 'application/xhtml+xml' ||
    /^<(?:!--|!doctype\b|\?xml\b|(?:html|head|body|title|div|main|p|h[1-6]|script|style|area|base|br|col|embed|hr|img|input|link|meta|param|source|track|wbr)(?=[\s/>]))/i.test(
      text
    ) ||
    (text.startsWith('<') && /<\/[a-z][\w:-]*\s*>/i.test(text));
  if (errorDocument) return incompleteReply;
  if (!versioned && !structured && mediaType !== 'application/json') {
    return { text, events: [] };
  }
  let payload: unknown;
  try {
    payload = JSON.parse(text);
  } catch {
    // An intermediary can preserve the media type but replace the body.
    // Render readable plain text while keeping partial protocol JSON out of chat.
    const looksLikeEnvelope = /^(?:\{\s*["}]|\[\s*(?:\[|\{|"))/.test(text);
    if (structured && (mediaType !== 'text/plain' || looksLikeEnvelope))
      return incompleteReply;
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
  const events: StorefrontAgentUiEvent[] = [];
  const discarded = { events: 0, products: 0 };
  for (const [eventIndex, event] of envelope.events.entries()) {
    if (events.length === storefrontAgentUiContract.maxEvents) {
      discarded.events += envelope.events.length - eventIndex;
      break;
    }
    if (
      !event ||
      typeof event !== 'object' ||
      !('products' in event) ||
      !Array.isArray(event.products)
    ) {
      discarded.events++;
      continue;
    }
    const products: StorefrontAgentUiProduct[] = [];
    for (const [productIndex, product] of event.products.entries()) {
      if (products.length === storefrontAgentUiContract.maxProductsPerEvent) {
        discarded.products += event.products.length - productIndex;
        break;
      }
      const parsed = storefrontAgentUiContract.productSchema.safeParse(product);
      if (parsed.success) products.push(parsed.data);
      else discarded.products++;
    }
    const parsed = storefrontAgentUiContract.eventSchema.safeParse({
      ...event,
      products,
    });
    if (parsed.success) events.push(parsed.data);
    else discarded.events++;
  }
  if (discarded.events || discarded.products) {
    log.warn('Shopping reply contained unusable card data', discarded);
  }
  return { text: envelope.text, events };
}
