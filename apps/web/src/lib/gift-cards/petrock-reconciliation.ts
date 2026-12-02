import 'server-only';

import { z } from 'zod';
import { giftCardWorkerConfigSchema } from '@/schemas/gift-card-worker-config';
import { createPetrockClient } from '../imei-providers/petrock/petrock-client';
import type { GiftCardCallback } from './petrock-worker';
import { createGiftCardWorkerStore } from './petrock-worker-store';
import { readGiftCardPetrockStatus } from './read-gift-card-petrock-status';
import { reconcileGiftCardOrder } from './reconcile-gift-card-order';

const callbackConfig = giftCardWorkerConfigSchema.extend({
  databaseCa: z.string().trim().startsWith('-----BEGIN CERTIFICATE-----'),
});

export async function reconcileGiftCardCallback(callback: GiftCardCallback) {
  const options = callbackConfig.parse({
    databaseUrl: process.env.GIFT_CARD_WEBHOOK_DATABASE_URL,
    databaseCa: process.env.GIFT_CARD_WEBHOOK_DATABASE_CA,
    petrockUrl: process.env.PETROCK_API_BASE_URL,
    petrockToken: process.env.PETROCK_API_TOKEN,
    evidenceKey: process.env.GIFT_CARD_EVIDENCE_KEY_HEX,
  });
  const provider = createPetrockClient({
    baseUrl: options.petrockUrl,
    token: options.petrockToken,
  });
  const { sql, ...store } = createGiftCardWorkerStore(options);
  try {
    return await reconcileGiftCardOrder(
      callback.orderId,
      {
        ...store,
        // The persisted supplier ID came from authenticated placement for
        // this merchant order. The callback only selects that saved pair.
        // The legacy rejection may omit IDs. Success must echo both.
        poll: (id) => readGiftCardPetrockStatus(provider, id),
      },
      callback
    );
  } finally {
    await sql.end({ timeout: 5 });
  }
}
