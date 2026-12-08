import type { SupabaseClient } from '@supabase/supabase-js';
import { logger } from '@/lib/logger';
import { connectOxygenRuntime } from '@/lib/payments/oxygen/runtime-connection';
import { performOxygenAction } from '@/lib/payments/oxygen/runtime-service';

const BOOKED_CANCEL_STAGES = new Set(['booked', 'approval_required']);

export type CancelOxygenBookingResult =
  | { ok: true }
  | { ok: false; status: 409 | 503; code: string; error: string };

/**
 * Releases any unpaid active Oxygen loan booking (`booked` /
 * `approval_required`) before the order row itself is cancelled so Oxygen
 * never holds an orphaned loan booking and `oxygen_private.guard_customer_cancellation`
 * observes the pre-booking `'plan_required'` stage. Fails closed if lookup
 * errors, provider runtime is unavailable, or payment settlement already began.
 */
export async function cancelOxygenBookingBeforeOrderCancel(
  supabase: SupabaseClient,
  orderId: string
): Promise<CancelOxygenBookingResult> {
  const { data: workflow, error: workflowError } = await supabase
    .from('oxygen_workflows')
    .select('id, stage, version')
    .eq('order_id', orderId)
    .maybeSingle();

  if (workflowError) {
    logger.error({
      message: 'Oxygen workflow lookup failed before customer cancellation',
      orderId,
      error: workflowError,
    });
    return {
      ok: false,
      status: 503,
      code: 'order_lookup_failed',
      error: 'Could not load the order. Please try again.',
    };
  }

  if (!workflow || !BOOKED_CANCEL_STAGES.has(workflow.stage)) {
    return { ok: true };
  }

  const connection = connectOxygenRuntime();
  if (!connection) {
    return {
      ok: false,
      status: 409,
      code: 'order_not_cancellable',
      error: 'This order can no longer be cancelled',
    };
  }

  try {
    await performOxygenAction(
      supabase,
      connection.worker,
      connection.provider,
      connection.partnerReference,
      connection.hosts,
      {
        workflowId: workflow.id,
        version: workflow.version,
        idempotencyKey: crypto.randomUUID(),
        command: { action: 'cancel_booking' },
      }
    );
    return { ok: true };
  } catch (error) {
    logger.warn({
      message: 'Oxygen cancel_booking failed before order cancellation',
      orderId,
      workflowId: workflow.id,
      error,
    });
    return {
      ok: false,
      status: 409,
      code: 'order_not_cancellable',
      error: 'This order can no longer be cancelled',
    };
  }
}
