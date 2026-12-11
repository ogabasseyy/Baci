import 'server-only';

import { giftCardWebhookConfigSchema } from '@/schemas/gift-card-webhook-config';
import { createPetrockClient } from '../imei-providers/petrock/petrock-client';
import type { GiftCardCallback } from './petrock-worker';
import { createGiftCardWorkerStore } from './petrock-worker-store';
import { readGiftCardPetrockStatus } from './read-gift-card-petrock-status';
import { reconcileGiftCardOrder } from './reconcile-gift-card-order';
import { sendGiftCardRefundEmail } from './refund-email';

export function reconcileGiftCardCallback(callback: GiftCardCallback) {
  return reconcile(callback.orderId, callback);
}

export function reconcileGiftCardPilotOrder(orderId: string) {
  return reconcile(orderId);
}

async function reconcile(orderId: string, callback?: GiftCardCallback) {
  const configuration = giftCardWebhookConfigSchema.safeParse({
    databaseUrl: process.env.GIFT_CARD_WEBHOOK_DATABASE_URL,
    databaseCa: process.env.GIFT_CARD_WEBHOOK_DATABASE_CA,
    petrockUrl: process.env.PETROCK_API_BASE_URL,
    petrockToken: process.env.PETROCK_API_TOKEN,
    evidenceKey: process.env.GIFT_CARD_EVIDENCE_KEY_HEX,
  });
  if (!configuration.success) {
    return { status: 'configuration_unavailable' } as const;
  }
  const options = configuration.data;
  const provider = createPetrockClient({
    baseUrl: options.petrockUrl,
    token: options.petrockToken,
  });
  const { sql, ...store } = createGiftCardWorkerStore(options);
  try {
    const result = await reconcileGiftCardOrder(
      orderId,
      {
        ...store,
        // The persisted supplier ID came from authenticated placement for
        // this merchant order. The callback only selects that saved pair.
        // The legacy rejection may omit IDs. Success must echo both.
        poll: (id) => readGiftCardPetrockStatus(provider, id),
      },
      callback
    );
    if (!callback) await sendGiftCardRefundEmail(orderId, store);
    return result;
  } finally {
    await sql.end({ timeout: 5 });
  }
}
