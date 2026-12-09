import 'server-only';
import { z } from 'zod';
import { logger } from '@/lib/logger';
import { runWithOxygenCallBudget } from './call-budget';
import { assertOxygenProviderEnvironment } from './provider-environment';
import { connectOxygenRuntime } from './runtime-connection';
import {
  oxygenRuntimeRpc,
  oxygenRuntimeSnapshotSchema,
} from './runtime-service';

const PRE_CANCEL_PAYMENT_CHECK_TIMEOUT_MS = 10_000;

const paymentConfirmationSchema = z.object({
  split_payment: z.object({ completed: z.boolean() }),
  repayment_setup: z.object({ completed: z.boolean() }),
});

export type PreCancelOxygenCheckResult =
  | { allowed: true }
  | { allowed: false; status: 409 | 503; code: string; error: string };

const BOOKED_STAGES = new Set(['booked', 'approval_required']);
const NON_CANCELLABLE_STAGES = new Set([
  'payment_required',
  'ready_for_activation',
  'activated',
  'reconciliation_required',
]);

function checkFailedResult(): PreCancelOxygenCheckResult {
  return {
    allowed: false,
    status: 503,
    code: 'oxygen_payment_check_failed',
    error:
      'Could not verify Oxygen loan payment status. Please try again shortly.',
  };
}

function alreadyPaidResult(): PreCancelOxygenCheckResult {
  return {
    allowed: false,
    status: 409,
    code: 'order_not_cancellable',
    error:
      'This order cannot be cancelled because Oxygen payment has already been completed.',
  };
}

function conflictResult(): PreCancelOxygenCheckResult {
  return {
    allowed: false,
    status: 409,
    code: 'order_not_cancellable',
    error:
      'This order cannot be cancelled right now because its Oxygen workflow changed or has an active operation in progress.',
  };
}

/**
 * Verifies with Oxygen (via non-mutating `payment` confirmation read) that a
 * booked workflow has NOT been funded before Postgres commits cancellation,
 * restock, and store-credit reversals.
 *
 * Fails closed (503) on runtime/network/timeout errors, and returns 409 after
 * persisting reconciliation state when Oxygen confirms payment is complete.
 */
export async function verifyUnpaidOxygenBookingBeforeCancel(
  workflowId: string
): Promise<PreCancelOxygenCheckResult> {
  const runtime = connectOxygenRuntime();
  if (!runtime) {
    logger.error({
      message: 'Oxygen runtime unavailable for pre-cancel payment verification',
      workflowId,
    });
    return checkFailedResult();
  }

  let worker: Awaited<ReturnType<typeof runtime.worker>>;
  let bookingReference: string;
  let workflowVersion: number;
  try {
    worker = await runtime.worker();
    const snapshot = oxygenRuntimeSnapshotSchema.parse(
      await oxygenRuntimeRpc(worker, 'worker_status', workflowId)
    );
    assertOxygenProviderEnvironment(runtime.provider, snapshot.environment);

    if (
      snapshot.state.paymentComplete === true ||
      NON_CANCELLABLE_STAGES.has(snapshot.stage)
    ) {
      return alreadyPaidResult();
    }

    if (!BOOKED_STAGES.has(snapshot.stage)) {
      return { allowed: true };
    }

    if (!snapshot.state.bookingReference) {
      logger.error({
        message:
          'Booked Oxygen workflow is missing bookingReference during cancel verification',
        workflowId,
        stage: snapshot.stage,
      });
      return checkFailedResult();
    }
    bookingReference = snapshot.state.bookingReference;
    workflowVersion = snapshot.version;
  } catch (error) {
    logger.error({
      message: 'Failed to inspect Oxygen workflow state before cancellation',
      workflowId,
      error,
    });
    return checkFailedResult();
  }

  const controller = new AbortController();
  const timeout = setTimeout(
    () => controller.abort(),
    PRE_CANCEL_PAYMENT_CHECK_TIMEOUT_MS
  );
  timeout.unref?.();

  const observedAt = new Date().toISOString();
  let paymentStatus: z.infer<typeof paymentConfirmationSchema>;
  try {
    const raw = await runWithOxygenCallBudget(
      {
        deadlineMs: Date.now() + PRE_CANCEL_PAYMENT_CHECK_TIMEOUT_MS,
        signal: controller.signal,
      },
      () =>
        runtime.provider.call('payment', {
          loan_reference: bookingReference,
        })
    );
    paymentStatus = paymentConfirmationSchema.parse(raw);
  } catch (error) {
    logger.error({
      message: 'Failed to verify Oxygen payment status before cancellation',
      workflowId,
      error,
    });
    return checkFailedResult();
  } finally {
    clearTimeout(timeout);
  }

  if (paymentStatus.split_payment.completed) {
    const flagResult = await worker
      .rpc('oxygen_booking_cancellation_background', {
        p_operation: 'flag_paid_booking',
        p_partner: runtime.partnerReference,
        p_environment: runtime.environment,
        p_payload: {
          workflowId,
          setupComplete: paymentStatus.repayment_setup.completed,
          bookingReference,
        },
      })
      .then(
        (res) => res,
        (err) => ({ data: null, error: { message: String(err) } })
      );

    if (flagResult.error) {
      logger.error({
        message:
          'Failed to persist paid-booking reconciliation flag before cancel rejection',
        workflowId,
        error: flagResult.error,
      });
    }

    return alreadyPaidResult();
  }

  const precheckResult = await worker
    .rpc('oxygen_booking_cancellation_background', {
      p_operation: 'record_precheck',
      p_partner: runtime.partnerReference,
      p_environment: runtime.environment,
      p_payload: {
        workflowId,
        workflowVersion,
        bookingReference,
        observedAt,
      },
    })
    .then(
      (res) => res,
      (err) => ({ data: null, error: { message: String(err) } })
    );
  if (precheckResult.error) {
    logger.error({
      message:
        'Failed to persist Oxygen unpaid pre-cancel verification before cancellation',
      workflowId,
      error: precheckResult.error,
    });
    return checkFailedResult();
  }
  const rawPrecheck = precheckResult.data;
  const precheckData =
    rawPrecheck && typeof rawPrecheck === 'object'
      ? (rawPrecheck as { recorded?: unknown; reason?: unknown })
      : null;
  if (precheckData?.recorded === true) {
    return { allowed: true };
  }
  if (precheckData?.recorded === false && precheckData.reason !== 'expired') {
    logger.warn({
      message:
        'Oxygen unpaid pre-cancel proof rejected because workflow is ineligible or busy',
      workflowId,
      result: rawPrecheck,
    });
    return conflictResult();
  }

  logger.error({
    message:
      precheckData?.reason === 'expired'
        ? 'Oxygen unpaid pre-cancel observation expired before persistence lock completed'
        : 'Oxygen unpaid pre-cancel RPC returned an ambiguous response',
    workflowId,
    result: rawPrecheck,
  });
  return checkFailedResult();
}
