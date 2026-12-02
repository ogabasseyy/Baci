import { z } from 'zod';
import {
  type GiftCardWorkerOrder,
  runGiftCardWorker,
} from '../lib/gift-cards/petrock-worker';
import { createGiftCardWorkerStore } from '../lib/gift-cards/petrock-worker-store';
import { readGiftCardPetrockStatus } from '../lib/gift-cards/read-gift-card-petrock-status';
import { giftCardWorkerConfigSchema } from '../schemas/gift-card-worker-config';
import { readPilotPetrockOffer } from '../lib/gift-cards/pilot-petrock-offer';
import { createPetrockClient } from '../lib/imei-providers/petrock/petrock-client';

const config = giftCardWorkerConfigSchema.extend({
  mode: z.enum(['submit', 'poll']),
  orderId: z.uuid(),
  feedbackUrl: z.url({ protocol: /^https$/ }),
});

async function main() {
  const options = config.parse({
    databaseUrl: process.env.GIFT_CARD_WORKER_DATABASE_URL,
    petrockUrl: process.env.PETROCK_API_BASE_URL,
    petrockToken: process.env.PETROCK_API_TOKEN,
    evidenceKey: process.env.GIFT_CARD_EVIDENCE_KEY_HEX,
    mode: process.argv[2],
    orderId: process.argv[3],
    feedbackUrl: process.env.GIFT_CARD_PETROCK_FEEDBACK_URL,
  });
  const petrockUrl = options.petrockUrl.replace(/\/+$/, '');
  const provider = createPetrockClient({ baseUrl: petrockUrl, token: options.petrockToken });
  const { sql, ...store } = createGiftCardWorkerStore(options);
  try {
    const result = await runGiftCardWorker(options, {
      ...store,
      async claim(order: GiftCardWorkerOrder) {
        const [row] = await sql<{ ok: boolean }[]>`
          select public.claim_gift_card_petrock_attempt(${order.id}::uuid, ${order.productId}, ${order.amountKobo}::bigint) as ok
        `;
        return row?.ok ? order : null;
      },
      async recordSubmission(id, providerOrderId) {
        const [row] = await sql<{ ok: boolean }[]>`
          select public.record_gift_card_petrock_submission(${id}::uuid, ${providerOrderId}) as ok
        `;
        if (!row?.ok) throw new Error('Submission receipt was not persisted');
      },
      async verifySupplierPrice(order) {
        return readPilotPetrockOffer(order.productId, petrockUrl, options.petrockToken);
      },
      submit: (order) => provider.submitGiftCardOrder({
        productId: order.productId,
        referenceId: order.id,
        feedbackUrl: options.feedbackUrl,
      }),
      poll: (providerId) => readGiftCardPetrockStatus(provider, providerId),
    });
    console.log(JSON.stringify({ orderId: options.orderId, ...result }));
    if (result.status === 'review' || result.status === 'submission_unknown') process.exitCode = 1;
  } finally {
    await sql.end({ timeout: 5 });
  }
}

main().catch((error: unknown) => {
  // Driver exceptions can contain connection settings or SQL values. Emit
  // only a known category and a validated database error code.
  const databaseError = error instanceof Error && error.name === 'PostgresError';
  const errorCode = databaseError && 'code' in error && typeof error.code === 'string'
    && /^[A-Z0-9]{5}$/.test(error.code) ? error.code : undefined;
  console.error(JSON.stringify({
    event: 'gift_card_worker_failed',
    category: error instanceof z.ZodError ? 'invalid_configuration'
      : databaseError ? 'database_failure' : 'worker_failure',
    errorCode,
    instruction: 'Check persisted order state before taking further action.',
  }));
  process.exitCode = 1;
});
