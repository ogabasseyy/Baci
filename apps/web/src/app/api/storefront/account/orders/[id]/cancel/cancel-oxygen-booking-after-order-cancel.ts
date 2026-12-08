import type { SupabaseClient } from '@supabase/supabase-js';
import { logger } from '@/lib/logger';
import { connectOxygenRuntime } from '@/lib/payments/oxygen/runtime-connection';
import { performOxygenAction } from '@/lib/payments/oxygen/runtime-service';

const BOOKED_CANCEL_STAGES = new Set(['booked', 'approval_required']);

export type PostCancelOxygenBookingResult =
  | { released: true }
  | {
      released: false;
      reason: 'lookup_failed' | 'runtime_unavailable' | 'cancel_booking_failed';
    };

/**
 * Releases any unpaid active Oxygen loan booking (`booked` /
 * `approval_required`) ONLY AFTER `cancel_order_as_customer` has committed the
 * order cancellation in Postgres. That guarantees `409` eligibility/race
 * failures never destroy a live Oxygen booking, and if provider cancellation
 * fails transiently after commit, the failure is logged with durable command
 * telemetry for reconciliation without undoing the cancelled order.
 */
export async function cancelOxygenBookingAfterOrderCancel(
  supabase: SupabaseClient,
  orderId: string
): Promise<PostCancelOxygenBookingResult> {
  const { data: workflow, error: workflowError } = await supabase
    .from('oxygen_workflows')
    .select('id, stage, version')
    .eq('order_id', orderId)
    .maybeSingle();

  if (workflowError) {
    logger.error({
      message:
        'Oxygen workflow lookup failed after customer cancellation; booking release may require reconciliation',
      orderId,
      error: workflowError,
    });
    return { released: false, reason: 'lookup_failed' };
  }

  if (!workflow || !BOOKED_CANCEL_STAGES.has(workflow.stage)) {
    return { released: true };
  }

  const connection = connectOxygenRuntime();
  if (!connection) {
    logger.error({
      message:
        'Oxygen runtime unavailable after customer cancellation; booked loan requires reconciliation',
      orderId,
      workflowId: workflow.id,
    });
    return { released: false, reason: 'runtime_unavailable' };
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
    return { released: true };
  } catch (error) {
    logger.error({
      message:
        'Oxygen cancel_booking failed after customer order cancellation; requires reconciliation',
      orderId,
      workflowId: workflow.id,
      error,
    });
    try {
      const worker = await connection.worker();
      await worker.rpc('oxygen_booking_cancellation_background', {
        p_operation: 'record_failure',
        p_partner: connection.partnerReference,
        p_environment: connection.environment,
        p_payload: {
          workflowId: workflow.id,
          error: error instanceof Error ? error.message : String(error),
        },
      });
    } catch {
      // The durable pending row is already committed by cancel_order_as_customer.
    }
    return { released: false, reason: 'cancel_booking_failed' };
  }
}
