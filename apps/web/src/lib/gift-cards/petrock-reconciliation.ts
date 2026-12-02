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

export const giftCardPetrockStatusOptions = {
  requireTerminalOrderUuid: true,
  allowLegacyGiftCardRejection: true,
} as const;

export const giftCardReconciliationConfig = z.object({
  databaseUrl: z.url({ protocol: /^postgres(?:ql)?$/ }),
  petrockUrl: z.url({ protocol: /^https$/, hostname: /(^|\.)petrock\.biz$/ }),
  petrockToken: z.string().min(1),
  evidenceKey: z.string().regex(/^[a-fA-F0-9]{64}$/),
});

const giftCardCallbackConfig = giftCardReconciliationConfig.extend({
  databaseCa: z.string().trim().startsWith('-----BEGIN CERTIFICATE-----'),
});

export function createGiftCardWorkerStore({
  databaseUrl,
  evidenceKey,
  databaseCa,
}: z.infer<typeof giftCardReconciliationConfig> & {
  databaseCa?: string;
}): Pick<GiftCardWorkerDependencies, 'read' | 'recordResult' | 'seal'> & {
  sql: ReturnType<typeof postgres>;
} {
  const sql = postgres(databaseUrl, {
    ssl: databaseCa
      ? { ca: databaseCa, rejectUnauthorized: true }
      : 'verify-full',
    max: 1,
    connect_timeout: 10,
    onnotice: () => undefined,
    connection: databaseCa
      ? undefined
      : {
          role: 'gift_card_petrock_worker',
          statement_timeout: 5000,
        },
  });

  async function withWorkerRole<T>(
    operation: (connection: postgres.ISql) => Promise<T>
  ): Promise<T> {
    if (!databaseCa) return operation(sql);
    // The session pooler does not forward the role supplied at startup.
    const { value } = await sql.begin(async (transaction) => {
      await transaction`set local role gift_card_petrock_worker`;
      await transaction`set local statement_timeout = '5s'`;
      return { value: await operation(transaction) };
    });
    return value;
  }
  return {
    sql,
    async read(id) {
      const [row] = await withWorkerRole(
        (connection) => connection<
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
      `
      );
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
      const [row] = await withWorkerRole(
        (connection) => connection<{ ok: boolean }[]>`
        select public.capture_gift_card_petrock_result(${id}::uuid, ${providerOrderId}, ${status}, ${sealedReplay}) as ok
      `
      );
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
  const options = giftCardCallbackConfig.parse({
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
        poll: (id) => provider.getOrder(id, giftCardPetrockStatusOptions),
      },
      callback
    );
  } finally {
    await sql.end({ timeout: 5 });
  }
}
