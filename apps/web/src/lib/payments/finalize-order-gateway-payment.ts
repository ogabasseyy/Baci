import { logger } from '@/lib/logger';
import { classifyPaidOrderReplay } from '@/lib/payments/classify-paid-order-replay';
import { confirmPaidOrderInventoryOrRollback } from '@/lib/payments/confirm-paid-order-inventory';
import { fileBlockedOrderPaymentReview } from '@/lib/payments/file-blocked-order-payment-review';
import { fileSettlementCaptureFailureReview } from '@/lib/payments/file-settlement-capture-failure-review';
import type {
  FinalizeOrderGatewayPaymentArgs,
  FinalizeOrderGatewayPaymentOutcome,
} from './finalize-order-gateway-payment-types';

export type {
  FinalizeOrderGatewayPaymentOutcome,
  FinalizeOrderGatewayPaymentTransaction,
} from './finalize-order-gateway-payment-types';

import { captureRichPaidOrderPaymentCompleted } from '@/lib/payments/capture-rich-paid-order-payment-completed';
import {
  handlePaidOrderSideEffectError,
  recordPostCompletionFailure,
} from '@/lib/payments/finalize-order-gateway-payment-recovery';
import { schedulePaidOrderNotifications } from '@/lib/payments/notify-paid-order';
import { toRichPaidOrder } from '@/lib/payments/paid-order-normalization';
import { PAID_ORDER_RICH_SELECT } from '@/lib/payments/paid-order-rich-select';
import { resolveOrderGatewayCompletion } from '@/lib/payments/resolve-order-gateway-completion';
import { runPaidOrderSideEffects } from '@/lib/payments/run-paid-order-side-effects';
import { settleCapturedOrderPayment } from '@/lib/payments/settle-captured-order-payment';
import { hasIncompleteSideEffects } from '@/lib/payments/side-effect-completion';

export async function finalizeOrderGatewayPayment({
  supabase,
  transaction,
  orderId,
  gateway,
  reference,
  gatewayResponse,
  wonTransactionFlip: externalTransactionFlip = false,
  actor,
  scheduleAfter,
  signal,
  fallbackDeadlineMs,
  emailMaxAttemptsPerSender,
  expectedOutstandingMinor,
  expectedBankOfferTerminalStatus,
}: FinalizeOrderGatewayPaymentArgs): Promise<FinalizeOrderGatewayPaymentOutcome> {
  const result = await resolveOrderGatewayCompletion({
    actor,
    expectedBankOfferTerminalStatus,
    expectedOutstandingMinor,
    gateway,
    gatewayResponse,
    merchantId: transaction.merchant_id,
    orderId,
    reference,
    signal,
    supabase,
    transactionId: transaction.id,
  });
  if (!result.ok) return result.outcome;
  const completion = result.completion;
  const wonTransactionFlip =
    'atomicTransactionFlip' in result
      ? result.atomicTransactionFlip
      : externalTransactionFlip;

  const blockedOutcome = await fileBlockedOrderPaymentReview({
    completion,
    gateway,
    orderId,
    reference,
    transactionGatewayReference: transaction.gateway_reference,
    transactionId: transaction.id,
  });
  if (blockedOutcome) return blockedOutcome;

  const {
    capturedOnAlreadyPaidOrder,
    healed,
    legacyPaidReplay,
    outboxState,
    shouldNotify,
    sideEffectsLookupFailed,
  } = await classifyPaidOrderReplay({
    alreadyCompleted: completion.already_completed,
    orderAlreadyPaid: completion.order_already_paid,
    orderId,
    orderUpdated: completion.order_updated,
    redvaultDuplicate: result.redvaultDuplicate,
    supabase,
    transactionId: transaction.id,
    wonTransactionFlip,
  });
  if (sideEffectsLookupFailed) {
    return {
      error: new Error('payment_side_effects_lookup_failed'),
      kind: 'completion_failed',
    };
  }

  const recordFailure = (error: unknown, logMessage: string) =>
    recordPostCompletionFailure({
      fileSettlementCaptureFailureReview,
      capturedOnAlreadyPaidOrder,
      error,
      gateway,
      logMessage,
      orderId,
      orderUpdated: completion.order_updated,
      reference,
      supabase,
      transactionGatewayReference: transaction.gateway_reference,
      transactionId: transaction.id,
      wonTransactionFlip,
    });

  const { data: order, error: orderFetchError } = await supabase
    .from('orders')
    .select(PAID_ORDER_RICH_SELECT)
    .eq('id', orderId)
    .single();

  if (orderFetchError || !order) {
    // Order IS paid, side effects have not run: persist pre-push markers so the
    // cron drain finds it past redeliveries (the wedge sweep skips paid orders).
    await recordFailure(
      orderFetchError,
      'Paid order fetch failed after atomic completion'
    );
    return { error: orderFetchError, kind: 'order_fetch_failed' };
  }

  let richOrder: ReturnType<typeof toRichPaidOrder>;
  try {
    richOrder = toRichPaidOrder(order, {
      merchantId: transaction.merchant_id,
    });
  } catch (normalizationError) {
    // Same recovery contract as a failed fetch.
    await recordFailure(
      normalizationError,
      'Paid order payload failed normalization after completion'
    );
    return { error: normalizationError, kind: 'order_fetch_failed' };
  }

  if (!capturedOnAlreadyPaidOrder && !result.redvaultInventoryConfirmed) {
    const inventoryOutcome = await confirmPaidOrderInventoryOrRollback({
      gateway,
      merchantId: transaction.merchant_id,
      orderId,
      orderWasUpdatedByThisCall: Boolean(completion.order_updated),
      previousPaymentStatus: completion.previous_payment_status,
      previousShippingStatus: completion.previous_shipping_status,
      reference,
      supabase,
      transactionGatewayReference: transaction.gateway_reference,
      transactionId: transaction.id,
    });
    if (inventoryOutcome.kind !== 'confirmed') {
      return inventoryOutcome;
    }
  }

  // Pre-outbox completions may still owe serialized inventory confirmation,
  // but their email and settlement ran inline. Confirm inventory, then stop
  // before the modern side-effect drain to avoid duplicating those effects.
  if (legacyPaidReplay) {
    return {
      capturedOnPaidOrder: false,
      healed,
      kind: 'completed',
      orderNumber: completion.order_number ?? null,
    };
  }

  if (
    !capturedOnAlreadyPaidOrder &&
    !result.redvaultDuplicate &&
    shouldNotify
  ) {
    await captureRichPaidOrderPaymentCompleted(richOrder, {
      gateway,
      paidAt:
        result.verifiedGatewayResponse?.paid_at ?? gatewayResponse?.paid_at,
      reference,
    });
    schedulePaidOrderNotifications({
      merchantId: transaction.merchant_id,
      richOrder,
      scheduleAfter,
    });
  }

  if (
    !capturedOnAlreadyPaidOrder &&
    !shouldNotify &&
    outboxState?.onlyFreshPrePushEvidence
  ) {
    logger.info({
      message: 'Deferring side-effect drain while pre-push evidence is fresh',
      orderId,
      reference,
    });
    return {
      healed,
      kind: 'completed',
      orderNumber: completion.order_number ?? null,
      sideEffectsIncomplete: true,
    };
  }

  const sideEffectArgs = {
    actor,
    emailMaxAttemptsPerSender,
    externalGatewayReference: reference,
    fallbackDeadlineMs,
    gatewayResponse: result.verifiedGatewayResponse,
    order: richOrder,
    scheduleAfter,
    settlementGateway: gateway,
    signal,
    supabase,
    transaction: {
      amount: transaction.amount,
      gateway_reference: transaction.gateway_reference ?? null,
      id: transaction.id,
      merchant_id: transaction.merchant_id,
      order_id: richOrder.id,
      platform_fee: transaction.platform_fee,
    },
  };

  let sideEffectsIncomplete = true;
  try {
    if (capturedOnAlreadyPaidOrder) {
      await settleCapturedOrderPayment(sideEffectArgs);
      logger.info({
        message: 'Settled a gateway capture on an order already paid elsewhere',
        orderId: richOrder.id,
        reference,
      });
      return {
        capturedOnPaidOrder: true,
        healed,
        kind: 'completed',
        orderNumber: completion.order_number ?? null,
      };
    }

    const sideEffectsResult = await runPaidOrderSideEffects(sideEffectArgs);
    sideEffectsIncomplete = hasIncompleteSideEffects(sideEffectsResult);
    logger.info({
      concurrentTakeoverSteps: sideEffectsResult.concurrentTakeoverSteps,
      failedSteps: sideEffectsResult.failedSteps,
      message: 'payment_side_effects executed',
      orderId: richOrder.id,
      ranSteps: sideEffectsResult.ranSteps,
      reference,
      skippedSteps: sideEffectsResult.skippedSteps,
    });
  } catch (sideEffectError) {
    const recovery = await handlePaidOrderSideEffectError({
      fileSettlementCaptureFailureReview,
      capturedOnAlreadyPaidOrder,
      gateway,
      orderId: richOrder.id,
      reference,
      sideEffectError,
      supabase,
      transactionGatewayReference: transaction.gateway_reference,
      transactionId: transaction.id,
    });
    if (recovery.capturedFailureOutcome) {
      return recovery.capturedFailureOutcome;
    }
  }

  return {
    capturedOnPaidOrder: capturedOnAlreadyPaidOrder,
    healed,
    kind: 'completed',
    orderNumber: completion.order_number ?? null,
    ...(sideEffectsIncomplete && { sideEffectsIncomplete: true as const }),
  };
}
