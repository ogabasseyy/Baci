import 'server-only';

import { createPetrockClient } from '../imei-providers/petrock/petrock-client';
import { runGiftCardWorker } from './petrock-worker';
import { createGiftCardWorkerStore } from './petrock-worker-store';
import { readRetailPetrockOffer } from './pilot-petrock-offer';
import { sendGiftCardProcessingEmail } from './processing-email';
import { readGiftCardPetrockStatus } from './read-gift-card-petrock-status';
import { sendGiftCardRefundEmail } from './refund-email';
import {
  getRetailGiftCardFeedbackUrl,
  getRetailWorkerConfig,
} from './retail-wallet';
import { sendGiftCardVoucherEmail } from './voucher-email';

export async function processRetailGiftCardQueue() {
  const config = getRetailWorkerConfig();
  if (!config.success) return { status: 'configuration_unavailable' } as const;
  const options = config.data;
  const feedbackUrl = getRetailGiftCardFeedbackUrl();
  const provider = createPetrockClient({
    baseUrl: options.petrockUrl.replace(/\/+$/, ''),
    token: options.petrockToken,
  });
  const { sql, ...store } = createGiftCardWorkerStore(options);
  try {
    const queue = await store.reserveRetailWork();
    const outcomes = await Promise.allSettled(
      queue.map(async (entry) => {
        const orderId = entry.id;
        if (
          entry.needs_submission &&
          (await store.refundExpiredUnattempted(orderId))
        ) {
          await sendGiftCardRefundEmail(orderId, store);
          return 'refunded';
        }
        // Keep settling existing orders even if checkout or submission config
        // has been switched off. Missing callback config blocks only placement.
        if (entry.needs_submission && !feedbackUrl)
          return 'configuration_unavailable';
        const outcome = await runGiftCardWorker(
          {
            mode: entry.needs_submission ? 'submit' : 'poll',
            orderId,
          },
          {
            ...store,
            verifySupplierPrice: (order) =>
              order.supplierUsdCents
                ? readRetailPetrockOffer(
                    order.productId,
                    order.supplierUsdCents,
                    options.petrockUrl,
                    options.petrockToken
                  )
                : Promise.resolve(false),
            submit: (order) => {
              if (!feedbackUrl) return Promise.resolve({ ok: false } as const);
              return provider.submitGiftCardOrder({
                productId: order.productId,
                referenceId: order.id,
                feedbackUrl,
              });
            },
            poll: (id) => readGiftCardPetrockStatus(provider, id),
          }
        );
        // Each RPC is atomic and returns no recipient if an event has already
        // been dispatched or this order is ineligible.
        if (!entry.needs_submission) {
          await sendGiftCardVoucherEmail(orderId, store, options.evidenceKey);
          await sendGiftCardRefundEmail(orderId, store);
          await sendGiftCardProcessingEmail(orderId, store);
        }
        if (
          outcome.status === 'review' ||
          outcome.status === 'submission_unknown'
        ) {
          console.warn('[gift-card-retail] Order requires reconciliation', {
            orderId,
            status: outcome.status,
          });
        }
        return outcome.status;
      })
    );
    const failed = outcomes.filter(
      (result) =>
        result.status === 'rejected' ||
        result.value === 'configuration_unavailable' ||
        result.value === 'submission_unknown'
    ).length;
    return {
      status: failed ? 'partial' : 'ok',
      checked: queue.length,
      failed,
    } as const;
  } finally {
    await sql.end({ timeout: 5 });
  }
}
