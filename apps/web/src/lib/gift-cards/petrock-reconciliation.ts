import 'server-only';

import { createCipheriv, randomBytes } from 'node:crypto';
import postgres from 'postgres';
import { z } from 'zod';
import { createPetrockClient } from '../imei-providers/petrock/petrock-client';
import {
  type GiftCardCallback,
  type GiftCardWorkerDependencies,
  reconcileGiftCardOrder,
} from './petrock-worker';
import { getPilotGiftCardOffer } from './pilot-wallet-config';

export const giftCardReconciliationConfig = z.object({
  databaseUrl: z.url({ protocol: /^postgres(?:ql)?$/ }),
  petrockUrl: z.url({ protocol: /^https$/, hostname: /(^|\.)petrock\.biz$/ }),
  petrockToken: z.string().min(1),
  evidenceKey: z.string().regex(/^[a-fA-F0-9]{64}$/),
});

export function createGiftCardWorkerStore({
  databaseUrl,
  evidenceKey,
}: z.infer<typeof giftCardReconciliationConfig>): Pick<
  GiftCardWorkerDependencies,
  'read' | 'recordResult' | 'seal'
> & { sql: ReturnType<typeof postgres> } {
  const sql = postgres(databaseUrl, {
    ssl: 'verify-full',
    max: 1,
    connect_timeout: 10,
    onnotice: () => undefined,
    connection: {
      role: 'gift_card_petrock_worker',
      statement_timeout: 5000,
    },
  });
  return {
    sql,
    async read(id) {
      const [row] = await sql<
        {
          id: string;
          product_id: string;
          amount_kobo: string;
          status: string;
          provider_order_id: string | null;
        }[]
      >`
        select id, product_id, amount_kobo, status, provider_order_id
        from public.read_gift_card_worker_order(${id}::uuid)
      `;
      if (!row || !getPilotGiftCardOffer(row.product_id)) return null;
      const amountKobo = Number(row.amount_kobo);
      if (!Number.isSafeInteger(amountKobo) || amountKobo <= 0) return null;
      return {
        id: row.id,
        productId: row.product_id,
        amountKobo,
        status: row.status,
        providerOrderId: row.provider_order_id ?? undefined,
      };
    },
    async recordResult(id, providerOrderId, status, sealedReplay) {
      const [row] = await sql<{ ok: boolean }[]>`
        select public.capture_gift_card_petrock_result(${id}::uuid, ${providerOrderId}, ${status}, ${sealedReplay}) as ok
      `;
      if (!row?.ok) throw new Error('Fulfillment evidence was not persisted');
    },
    seal(replay, orderId) {
      const iv = randomBytes(12);
      const cipher = createCipheriv(
        'aes-256-gcm',
        Buffer.from(evidenceKey, 'hex'),
        iv
      );
      cipher.setAAD(Buffer.from(orderId, 'utf8'));
      const ciphertext = Buffer.concat([
        cipher.update(replay, 'utf8'),
        cipher.final(),
      ]);
      return ['v1', iv, cipher.getAuthTag(), ciphertext]
        .map((value) =>
          typeof value === 'string' ? value : value.toString('base64url')
        )
        .join('.');
    },
  };
}

export async function reconcileGiftCardCallback(callback: GiftCardCallback) {
  const options = giftCardReconciliationConfig.parse({
    databaseUrl: process.env.GIFT_CARD_WORKER_DATABASE_URL,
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
        // Both identifiers were matched to the persisted submission before
        // this authenticated, order-scoped request. The legacy reply omits them.
        poll: (id) => provider.getOrder(id),
      },
      callback
    );
  } finally {
    await sql.end({ timeout: 5 });
  }
}
