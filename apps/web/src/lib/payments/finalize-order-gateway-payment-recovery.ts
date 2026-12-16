import type { SupabaseClient } from '@supabase/supabase-js';
import { logger } from '@/lib/logger';
import type { fileSettlementCaptureFailureReview } from '@/lib/payments/file-settlement-capture-failure-review';
import { persistPaidOrderSideEffectRetry } from '@/lib/payments/paid-order-retry-persistence';
import { persistPrePushRetryMarkers } from '@/lib/payments/persist-pre-push-retry-markers';

export async function recordPostCompletionFailure({
  fileSettlementCaptureFailureReview,
  capturedOnAlreadyPaidOrder,
  error,
  gateway,
  logMessage,
  orderId,
  orderUpdated,
  reference,
  supabase,
  transactionGatewayReference,
  transactionId,
  wonTransactionFlip,
}: {
  fileSettlementCaptureFailureReview: typeof fileSettlementCaptureFailureReview;
  capturedOnAlreadyPaidOrder: boolean;
  error: unknown;
  gateway: 'juicyway' | 'korapay' | 'paystack' | 'piggyvest';
  logMessage: string;
  orderId: string;
  orderUpdated: boolean | undefined;
  reference: string;
  supabase: SupabaseClient;
  transactionGatewayReference?: string | null;
  transactionId: string;
  wonTransactionFlip: boolean;
}): Promise<void> {
  if (capturedOnAlreadyPaidOrder) {
    await fileSettlementCaptureFailureReview({
      error,
      gateway,
      orderId,
      reference: transactionGatewayReference ?? reference,
      transactionId,
    });
  } else if (wonTransactionFlip || orderUpdated) {
    await persistPrePushRetryMarkers({
      error,
      logMessage,
      orderId,
      reference,
      supabase,
      transactionId,
    });
  }
}

export async function handlePaidOrderSideEffectError({
  fileSettlementCaptureFailureReview,
  capturedOnAlreadyPaidOrder,
  gateway,
  orderId,
  reference,
  sideEffectError,
  supabase,
  transactionGatewayReference,
  transactionId,
}: {
  fileSettlementCaptureFailureReview: typeof fileSettlementCaptureFailureReview;
  capturedOnAlreadyPaidOrder: boolean;
  gateway: 'juicyway' | 'korapay' | 'paystack' | 'piggyvest';
  orderId: string;
  reference: string;
  sideEffectError: unknown;
  supabase: SupabaseClient;
  transactionGatewayReference?: string | null;
  transactionId: string;
}): Promise<{
  capturedFailureOutcome?: { error: unknown; kind: 'completion_failed' };
}> {
  if (capturedOnAlreadyPaidOrder) {
    await fileSettlementCaptureFailureReview({
      error: sideEffectError,
      gateway,
      orderId,
      reference: transactionGatewayReference ?? reference,
      transactionId,
    });
    logger.error({
      error: sideEffectError,
      message: 'Settlement-only capture failed and was filed for review',
      orderId,
      reference,
      transactionId,
    });
    return {
      capturedFailureOutcome: {
        error: sideEffectError,
        kind: 'completion_failed',
      },
    };
  }

  await persistPaidOrderSideEffectRetry({
    error: sideEffectError,
    orderId,
    reference,
    supabase,
    transaction: { id: transactionId },
  });
  logger.error({
    error:
      sideEffectError instanceof Error
        ? { message: sideEffectError.message, stack: sideEffectError.stack }
        : sideEffectError,
    message: 'Paid order side effects failed after payment completion',
    orderId,
    reference,
    transactionId,
  });
  return {};
}
