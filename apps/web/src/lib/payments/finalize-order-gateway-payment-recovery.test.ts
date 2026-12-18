import type { SupabaseClient } from '@supabase/supabase-js';
import { expect, it, vi } from 'vitest';
import {
  handlePaidOrderSideEffectError,
  recordPostCompletionFailure,
} from './finalize-order-gateway-payment-recovery';

vi.mock('@/lib/logger', () => ({ logger: { error: vi.fn() } }));
it('uses the caller’s review writer for both already-paid recovery paths', async () => {
  const fileSettlementCaptureFailureReview = vi.fn().mockResolvedValue(true);
  const error = Error('synthetic failure');
  const args = {
    capturedOnAlreadyPaidOrder: true,
    fileSettlementCaptureFailureReview,
    gateway: 'juicyway' as const,
    orderId: 'qa',
    reference: 'fallback',
    transactionGatewayReference: 'gateway-ref',
    transactionId: 'test',
    supabase: {} as SupabaseClient,
  };
  await recordPostCompletionFailure({
    ...args,
    error,
    logMessage: 'test',
    orderUpdated: false,
    wonTransactionFlip: false,
  });
  const result = await handlePaidOrderSideEffectError({
    ...args,
    sideEffectError: error,
  });
  expect(result.capturedFailureOutcome?.kind).toBe('completion_failed');
  expect(fileSettlementCaptureFailureReview).toHaveBeenCalledTimes(2);
  for (const [review] of fileSettlementCaptureFailureReview.mock.calls)
    expect(review).toEqual({
      error,
      gateway: 'juicyway',
      orderId: 'qa',
      reference: 'gateway-ref',
      transactionId: 'test',
    });
});
