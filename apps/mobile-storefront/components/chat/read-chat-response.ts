import {
  SANTA_WISH_OFFER_MEDIA_TYPE,
  santaWishOfferReplySchema,
} from '@baci/shared/lib/santa-wish-offer';
import { SANTA_MERCHANT_SLUG_HEADER } from './constants';

export async function readChatResponseText(response: {
  text: () => Promise<string>;
}): Promise<string> {
  return (await response.text()).trim();
}

export async function readSantaWishResponse(
  response: Response,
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
      text: 'Santa couldn’t confirm an offer. Please try your wish again.',
      offers: [],
    };
  }

  const parsed = santaWishOfferReplySchema.safeParse(await response.json());
  if (!parsed.success) throw new Error('Invalid Santa offer reply');
  return {
    merchantSlug,
    text: parsed.data.reply.trim(),
    offers: parsed.data.offers,
  };
}
