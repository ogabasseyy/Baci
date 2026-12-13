import {
  type StorefrontAgentUiEvent,
  type StorefrontAgentUiProduct,
  storefrontAgentUiContract,
} from '@baci/shared/contracts/storefront-agent-ui';
import { createLogger } from '@/lib/logger';
import { shoppingReplyEnvelope } from '@/schemas/shopping-reply-envelope';
import { verifiedSourcesSchema } from '@/schemas/shopping-reply-verified-sources';
import { readChatResponseText } from './read-chat-response';

const log = createLogger('ChatWidget');

function readVerifiedSources(headers: Pick<Headers, 'get'>) {
  const value = headers.get(storefrontAgentUiContract.verifiedSourcesHeader);
  if (!value || value.length > 500) return undefined;
  try {
    const parsed = verifiedSourcesSchema.safeParse(JSON.parse(value));
    return parsed.success ? parsed.data : undefined;
  } catch {
    return undefined;
  }
}

export async function readShoppingChatReply(
  response: Parameters<typeof readChatResponseText>[0] & {
    headers: Pick<Headers, 'get'>;
  }
): Promise<{
  text: string;
  events: StorefrontAgentUiEvent[];
  verifiedSources?: string[];
  santaHelp?: true;
}> {
  const text = await readChatResponseText(response);
  const mediaType = response.headers
    .get('content-type')
    ?.split(';', 1)[0]
    .trim()
    .toLowerCase();
  const versioned = mediaType === storefrontAgentUiContract.mediaType;
  const incompleteReply = {
    text: 'I received an incomplete reply. Please try again.',
    events: [],
  };
  if (text === null) {
    log.warn('Shopping reply exceeded the body size limit');
    return incompleteReply;
  }
  if (!text) return { text, events: [] };
  const plainReply = () => {
    const readable =
      storefrontAgentUiContract.responseSchema.shape.text.safeParse(text);
    return readable.success
      ? { text: readable.data, events: [] }
      : incompleteReply;
  };
  const structured = text.startsWith('{') || text.startsWith('[');
  const errorDocument =
    mediaType === 'text/html' ||
    mediaType === 'application/xhtml+xml' ||
    /^<(?:!--|!doctype\b|\?xml\b|(?:html|head|body|title|div|main|p|h[1-6]|script|style|area|base|br|col|embed|hr|img|input|link|meta|param|source|track|wbr|article|aside|footer|header|nav|section|summary)(?=[\s/>]))/i.test(
      text
    ) ||
    /^<[a-z][\w:.-]*(?:\s+[\w:.-]+\s*=|[^<>]*\/\s*>)/i.test(text) ||
    (text.startsWith('<') && /<\/[a-z][\w:-]*\s*>/i.test(text));
  if (errorDocument) return incompleteReply;
  if (!versioned && !structured && mediaType !== 'application/json') {
    return plainReply();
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
    return plainReply();
  }
  const parsedEnvelope = shoppingReplyEnvelope.safeParse(payload);
  if (!parsedEnvelope.success) return incompleteReply;
  const envelope = parsedEnvelope.data;
  if (
    versioned &&
    envelope.version !== 1 &&
    Array.isArray(envelope.events) &&
    envelope.events.length
  ) {
    log.warn('Shopping reply used an unsupported card version');
  }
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
  const verifiedSources = readVerifiedSources(response.headers);
  return {
    text: envelope.text,
    events,
    ...(response.headers.get(storefrontAgentUiContract.actionHeader) ===
      storefrontAgentUiContract.writeSantaLetter &&
    !envelope.events.length &&
    storefrontAgentUiContract.responseSchema.safeParse(payload).success
      ? { santaHelp: true as const }
      : {}),
    ...(verifiedSources ? { verifiedSources } : {}),
  };
}
