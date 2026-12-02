import 'server-only';

import { createHmac } from 'node:crypto';
import { z } from 'zod';

const settings = z.object({
  userId: z.uuid(),
  orderId: z.uuid(),
  presentationKey: z.string().min(32),
});

export const PILOT_PRODUCT_ID = '2844';
export const PILOT_SUPPLIER_USD_CENTS = 1027;

const pilotOffers = new Map([
  [
    PILOT_PRODUCT_ID,
    {
      usdCents: PILOT_SUPPLIER_USD_CENTS,
      denomination: 10,
      minKobo: 1_000_000,
      maxKobo: 3_000_000,
    },
  ],
  [
    '3633',
    { usdCents: 442, denomination: 4, minKobo: 300_000, maxKobo: 999_999 },
  ],
]);

export function getPilotGiftCardOffer(productId: string) {
  return pilotOffers.get(productId);
}

const approvedAmount = z
  .string()
  .regex(/^\d{6,7}$/)
  .transform(Number);

export function getGiftCardPilotConfig() {
  if (process.env.OGABASSEY_GIFT_CARD_PILOT !== 'true') return null;
  const parsed = settings.safeParse({
    userId: process.env.GIFT_CARD_PILOT_USER_ID,
    orderId: process.env.GIFT_CARD_PILOT_ORDER_ID,
    presentationKey: process.env.GIFT_CARD_WALLET_QUOTE_HMAC,
  });
  const amount = approvedAmount.safeParse(
    process.env.GIFT_CARD_PILOT_APPROVED_KOBO
  );
  const productId = process.env.GIFT_CARD_PILOT_PRODUCT_ID ?? PILOT_PRODUCT_ID;
  const offer = getPilotGiftCardOffer(productId);
  if (
    !parsed.success ||
    !amount.success ||
    !offer ||
    amount.data < offer.minKobo ||
    amount.data > offer.maxKobo
  )
    return null;
  return {
    ...parsed.data,
    approvedKobo: amount.data,
    productId,
    denomination: offer.denomination,
    presentationKey: createHmac('sha256', parsed.data.presentationKey)
      .update('baci:gift-card-pilot-presentation-key:v1')
      .digest('hex'),
  };
}
