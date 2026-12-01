import 'server-only';

import { createHmac } from 'node:crypto';
import { z } from 'zod';

const settings = z.object({
  userId: z.uuid(),
  orderId: z.uuid(),
  presentationKey: z.string().min(32),
});

export const PILOT_PRODUCT_ID = '2844';
export function getGiftCardPilotEconomics() {
  const result = z
    .object({
      approvedKobo: z.string().regex(/^[1-9][0-9]{0,8}$/),
      supplierUsdCents: z.string().regex(/^[1-9][0-9]{0,6}$/),
    })
    .safeParse({
      approvedKobo: process.env.GIFT_CARD_PILOT_APPROVED_KOBO ?? '1673573',
      supplierUsdCents:
        process.env.GIFT_CARD_PILOT_SUPPLIER_USD_CENTS ?? '1028',
    });
  if (!result.success) return null;
  return {
    approvedKobo: Number(result.data.approvedKobo),
    supplierUsd: Number(result.data.supplierUsdCents) / 100,
  };
}

export function getGiftCardPilotConfig() {
  if (process.env.OGABASSEY_GIFT_CARD_PILOT !== 'true') return null;
  const parsed = settings.safeParse({
    userId: process.env.GIFT_CARD_PILOT_USER_ID,
    orderId: process.env.GIFT_CARD_PILOT_ORDER_ID,
    presentationKey: process.env.GIFT_CARD_WALLET_QUOTE_HMAC,
  });
  const economics = getGiftCardPilotEconomics();
  if (!parsed.success || !economics) return null;
  return {
    ...parsed.data,
    ...economics,
    presentationKey: createHmac('sha256', parsed.data.presentationKey)
      .update('baci:gift-card-pilot-presentation-key:v1')
      .digest('hex'),
  };
}
