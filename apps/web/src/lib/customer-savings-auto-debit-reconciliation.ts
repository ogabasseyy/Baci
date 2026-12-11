import 'server-only';

import { z } from 'zod';
import type { SavingsAutoDebitDatabaseClient } from '@/lib/customer-savings-auto-debit-types';
import { applySavingsContribution } from '@/lib/customer-savings-paystack-webhook';
import { creditWalletTopUp } from '@/lib/customer-wallet-top-up';
import { logger } from '@/lib/logger';
import type { PaystackResult } from '@/lib/paystack';
import { verifyTransaction } from '@/lib/verify-paystack-transaction';

const reviewBatchSchema = z
  .array(
    z.object({
      reviewId: z.uuid(),
      transactionId: z.uuid(),
      merchantId: z.uuid(),
      customerId: z.uuid(),
      goalId: z.uuid(),
      reference: z
        .string()
        .regex(/^SVG-[0-9a-f]{12}-[0-9]{4}-[0-9]{2}-[0-9]{2}$/),
      idempotencyKey: z.string().min(1),
      amountKobo: z.number().int().positive(),
    })
  )
  .max(4);
const evidenceSchema = z.object({
  status: z.enum(['success', 'failed']),
  reference: z.string(),
  amount: z.number().int().positive(),
  currency: z.literal('NGN'),
});

export async function reconcileStaleSantaDebits({
  supabase,
  verify = verifyTransaction,
  creditWalletTopUpFn = creditWalletTopUp,
}: {
  supabase: SavingsAutoDebitDatabaseClient;
  verify?: (
    reference: string,
    signal: AbortSignal
  ) => Promise<PaystackResult<unknown>>;
  creditWalletTopUpFn?: typeof creditWalletTopUp;
}) {
  const { data, error } = await supabase.rpc('claim_stale_santa_debit_reviews');
  const batch = reviewBatchSchema.safeParse(data);
  if (error || !batch.success)
    throw new Error('Could not claim stale Santa Savings debit reviews');

  await Promise.all(
    batch.data.map(async (attempt) => {
      try {
        // Verify is a read-only provider call. Missing or ambiguous evidence
        // leaves the durable review and both payment keys in place.
        const verification = await verify(
          attempt.reference,
          AbortSignal.timeout(4_000)
        );
        if (!verification.success) return;
        const evidence = evidenceSchema.safeParse(verification.data);
        if (
          !evidence.success ||
          evidence.data.reference !== attempt.reference ||
          evidence.data.amount !== attempt.amountKobo
        )
          return;

        const outcome =
          evidence.data.status === 'success' ? 'settled' : 'failed';
        if (outcome === 'settled') {
          // Apply money Paystack already collected using the same idempotent
          // wallet credit and savings allocation as the signed webhook.
          await applySavingsContribution({
            amount: attempt.amountKobo / 100,
            creditWalletTopUpFn,
            customerId: attempt.customerId,
            goalId: attempt.goalId,
            idempotencyKey: attempt.idempotencyKey,
            merchantId: attempt.merchantId,
            reference: attempt.reference,
            supabase,
            transactionId: attempt.transactionId,
          });
        }
        const { error: finishError, data: finished } = await supabase.rpc(
          'finish_santa_debit_review',
          {
            p_review_id: attempt.reviewId,
            p_outcome: outcome,
          }
        );
        if (finishError || finished !== true)
          throw new Error('Could not finish the Santa debit review');
      } catch {
        logger.warn({
          message: 'Santa Savings debit review remains open',
          reviewId: attempt.reviewId,
        });
      }
    })
  );
}
