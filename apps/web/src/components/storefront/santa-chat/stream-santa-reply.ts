import { parseSantaWishWindowNotice } from '@baci/shared/lib/santa-holiday';
import {
  SANTA_WISH_OFFER_MEDIA_TYPE,
  type SantaWishOffer,
  santaWishOfferReplySchema,
} from '@baci/shared/lib/santa-wish-offer';
import type { Dispatch, SetStateAction } from 'react';
import { readSantaMerchantSlug } from './read-santa-merchant-slug';
import { stripSantaActions } from './types';

const UNSUPPORTED_OFFER_NOTICE =
  'Santa couldn’t verify an offer just now. Please try again in a moment.';

async function parseStructuredSantaReply(response: Response): Promise<{
  reply: string;
  offers: SantaWishOffer[];
  structured: boolean;
}> {
  try {
    const parsed = santaWishOfferReplySchema.safeParse(await response.json());
    // A previous API could return prices with only a client-side deadline.
    if (
      parsed.success &&
      parsed.data.offers.every((offer) => offer.santaOfferId)
    )
      return { ...parsed.data, structured: true };
  } catch {
    // Suppress malformed JSON bodies instead of surfacing a connection error.
  }
  return { reply: UNSUPPORTED_OFFER_NOTICE, offers: [], structured: false };
}

export interface SantaDialogMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  imageUrl?: string;
}

export interface StreamSantaReplyOptions {
  updatedMessages: SantaDialogMessage[];
  customerEmail?: string | null;
  abortControllerRef: { current: AbortController | null };
  setMessages: Dispatch<SetStateAction<SantaDialogMessage[]>>;
  onCartAction: (
    offer: SantaWishOffer,
    replyMerchantSlug: string
  ) => Promise<void>;
  expectedMerchantSlug?: string | null;
  onMerchantSlug: (merchantSlug: string) => void;
}

export class SantaChatAvailabilityError extends Error {
  constructor(status: 429 | 503) {
    super(
      status === 429
        ? 'Santa’s workshop is busy. Please try again in a moment.'
        : 'Santa chat is unavailable right now. You can still ask a question on the campaign page.'
    );
    this.name = 'SantaChatAvailabilityError';
  }
}

// Module-scope helper: keeps throw-in-try out of the component body so
// React Compiler can memoize SantaChatDialog.
export async function streamSantaReply({
  updatedMessages,
  customerEmail,
  abortControllerRef,
  setMessages,
  onCartAction,
  expectedMerchantSlug,
  onMerchantSlug,
}: StreamSantaReplyOptions): Promise<void> {
  // Cancel any previous in-flight request
  abortControllerRef.current?.abort();
  const controller = new AbortController();
  abortControllerRef.current = controller;

  const response = await fetch('/api/chat/santa', {
    method: 'POST',
    headers: {
      Accept: SANTA_WISH_OFFER_MEDIA_TYPE,
      'Content-Type': 'application/json',
      ...(expectedMerchantSlug
        ? { 'x-baci-storefront-slug': expectedMerchantSlug }
        : {}),
    },
    signal: controller.signal,
    body: JSON.stringify({
      messages: updatedMessages.map(({ role, content }) => ({ role, content })),
      ...(customerEmail ? { customerEmail } : {}),
    }),
  });

  if (!response.ok) {
    if (response.status === 429 || response.status === 503) {
      throw new SantaChatAvailabilityError(response.status);
    }
    const body: unknown =
      response.status === 409 ? await response.json().catch(() => null) : null;
    const notice = parseSantaWishWindowNotice(body);
    if (notice) {
      setMessages((previous) => [
        ...previous,
        { id: `assistant-${Date.now()}`, role: 'assistant', content: notice },
      ]);
      return;
    }
    throw new Error('Failed to get response from Santa');
  }

  const contentType = response.headers.get('Content-Type')?.split(';', 1)[0];
  const merchantSlug = readSantaMerchantSlug(response);
  if (
    merchantSlug &&
    expectedMerchantSlug &&
    merchantSlug !== expectedMerchantSlug
  ) {
    throw new Error('Santa answered for a different storefront');
  }

  // During a rollback an older server can still return text with a
  // proposed price. A structured response is required to present an offer.
  const { reply, offers, structured } =
    contentType === SANTA_WISH_OFFER_MEDIA_TYPE
      ? await parseStructuredSantaReply(response)
      : { reply: UNSUPPORTED_OFFER_NOTICE, offers: [], structured: false };
  if (controller.signal.aborted) return;
  if (!merchantSlug && offers.length) {
    throw new Error('Santa offer has no storefront');
  }
  if (merchantSlug && structured) {
    onMerchantSlug(merchantSlug);
  }
  const content =
    stripSantaActions(reply) || 'Please tell Santa what you are looking for.';
  setMessages((previous) => [
    ...previous,
    { id: `assistant-${Date.now()}`, role: 'assistant', content },
  ]);
  if (!merchantSlug) return;

  const processedProducts = new Set<string>();
  const pendingActions: Promise<void>[] = [];
  for (const offer of offers) {
    if (controller.signal.aborted) return;
    if (processedProducts.has(offer.productId)) continue;
    processedProducts.add(offer.productId);
    pendingActions.push(onCartAction(offer, merchantSlug));
  }
  await Promise.allSettled(pendingActions);
}
