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
const approvedAmount = z
  .string()
  .regex(/^\d{7}$/)
  .transform(Number)
  .pipe(z.number().int().min(1_000_000).max(3_000_000));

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
  if (!parsed.success || !amount.success) return null;
  return {
    ...parsed.data,
    approvedKobo: amount.data,
    presentationKey: createHmac('sha256', parsed.data.presentationKey)
      .update('baci:gift-card-pilot-presentation-key:v1')
      .digest('hex'),
  };
}
