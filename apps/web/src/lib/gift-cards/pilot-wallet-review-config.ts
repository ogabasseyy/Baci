import 'server-only';

import { z } from 'zod';
import {
  getPilotGiftCardOffer,
  PILOT_PRODUCT_ID,
} from './get-pilot-gift-card-offer';
import {
  getGiftCardPreviewCatalog,
  isGiftCardPreviewEnabled,
} from './preview-catalog';

// Review has no order ID, signing key, or approved debit amount.
export function getGiftCardPilotReviewConfig() {
  if (!isGiftCardPreviewEnabled('ogabassey')) return null;
  const user = z.uuid().safeParse(process.env.GIFT_CARD_PILOT_USER_ID);
  const productId = process.env.GIFT_CARD_PILOT_PRODUCT_ID ?? PILOT_PRODUCT_ID;
  const card = getGiftCardPreviewCatalog().find(
    (item) => item.id === productId
  );
  const rateKey = process.env.JUICYWAY_EXCHANGE_RATE_READ_KEY?.trim();
  const markupRaw = process.env.OGABASSEY_GIFT_CARD_PREVIEW_MARKUP_BPS;
  const markup = Number(markupRaw);
  if (
    !user.success ||
    !card ||
    card.usdCents !== getPilotGiftCardOffer(productId)?.usdCents ||
    !rateKey ||
    !markupRaw?.trim() ||
    !Number.isSafeInteger(markup) ||
    markup < 0
  ) {
    return null;
  }
  return {
    userId: user.data,
    productId,
    usdCents: card.usdCents,
    markup,
    rateKey,
  };
}
