import {
  SANTA_WISH_OFFER_MEDIA_TYPE,
  santaWishOfferReplySchema,
} from '@baci/shared/lib/santa-wish-offer';
import { createLogger } from '@/lib/logger';
import { SANTA_MERCHANT_SLUG_HEADER } from './constants';

const log = createLogger('ChatWidget');
const SANTA_UNCONFIRMED_OFFER_REPLY =
  'Santa couldn’t confirm an offer. Please try your wish again.';

function rejectSantaWishResponse(
  merchantSlug: string,
  reason: 'body_size_limit' | 'invalid_json' | 'invalid_schema'
) {
  log.warn('Santa offer reply rejected', { merchantSlug, reason });
  return {
    merchantSlug,
    rejected: true,
    text: SANTA_UNCONFIRMED_OFFER_REPLY,
    offers: [],
  };
}

type ChatResponseBody = {
  headers?: Pick<Headers, 'get'>;
  body?: {
    getReader(): Pick<
      ReadableStreamDefaultReader<Uint8Array>,
      'read' | 'cancel' | 'releaseLock'
    >;
  } | null;
  text: () => Promise<string>;
};

const MAX_CHAT_REPLY_BYTES = 256_000;

export async function readChatResponseText(
  response: ChatResponseBody
): Promise<string | null> {
  if (Number(response.headers?.get('content-length')) > MAX_CHAT_REPLY_BYTES) {
    const reader = response.body?.getReader();
    void reader?.cancel().catch(() => undefined);
    reader?.releaseLock();
    return null;
  }
  const reader = response.body?.getReader();
  if (!reader) {
    const text = await response.text();
    if (
      text.length > MAX_CHAT_REPLY_BYTES ||
      new TextEncoder().encode(text).byteLength > MAX_CHAT_REPLY_BYTES
    ) {
      return null;
    }
    return text.trim();
  }
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for (
      let chunk = await reader.read();
      !chunk.done;
      chunk = await reader.read()
    ) {
      size += chunk.value.byteLength;
      if (size > MAX_CHAT_REPLY_BYTES) {
        void reader.cancel().catch(() => undefined);
        return null;
      }
      if (chunk.value.byteLength) chunks.push(chunk.value);
    }
  } finally {
    reader.releaseLock();
  }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder().decode(bytes).trim();
}

export async function readSantaWishResponse(
  response: ChatResponseBody & { headers: Pick<Headers, 'get'> },
  expectedMerchantSlug: string
) {
  const merchantSlug = response.headers.get(SANTA_MERCHANT_SLUG_HEADER)?.trim();
  const contentType = response.headers
    .get('content-type')
    ?.split(';', 1)[0]
    ?.trim();
  if (
    contentType !== SANTA_WISH_OFFER_MEDIA_TYPE ||
    !merchantSlug ||
    merchantSlug !== expectedMerchantSlug
  ) {
    return {
      merchantSlug,
      rejected: true,
      text: SANTA_UNCONFIRMED_OFFER_REPLY,
      offers: [],
    };
  }

  const body = await readChatResponseText(response);
  if (body === null) {
    return rejectSantaWishResponse(merchantSlug, 'body_size_limit');
  }

  let raw: unknown;
  try {
    raw = JSON.parse(body);
  } catch {
    return rejectSantaWishResponse(merchantSlug, 'invalid_json');
  }

  const parsed = santaWishOfferReplySchema.safeParse(raw);
  if (
    !parsed.success ||
    !parsed.data.reply.trim() ||
    parsed.data.offers.some((offer) => !offer.santaOfferId)
  ) {
    return rejectSantaWishResponse(merchantSlug, 'invalid_schema');
  }

  return {
    merchantSlug,
    rejected: false,
    text: parsed.data.reply.trim(),
    offers: parsed.data.offers,
  };
}
