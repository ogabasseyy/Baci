import type { SupabaseClient } from '@supabase/supabase-js';
import { logger } from '@/lib/logger';
import { runOxygenBookingCancellationBackground } from '@/lib/payments/oxygen/background-booking-cancellation';
import { connectOxygenRuntime } from '@/lib/payments/oxygen/runtime-connection';

export type GuestPostCancelOxygenResult =
  | { attempted: false }
  | {
      attempted: true;
      released: boolean;
      reason?: 'runtime_unavailable' | 'release_failed';
    };

/**
 * Releases an unpaid active guest Oxygen loan booking (`booked` /
 * `approval_required`) right after `cancel_storefront_order_as_guest` commits.
 * A token-gated anon probe confirms a pending booking cancellation job exists
 * before invoking the restricted Oxygen worker runtime scoped to that order;
 * transient errors keep the committed queue row armed for background drain.
 */
export async function cancelGuestOxygenBookingAfterOrderCancel(
  supabase: Pick<SupabaseClient, 'rpc'>,
  orderId: string,
  trackingToken: string
): Promise<GuestPostCancelOxygenResult> {
  const { data: hasPendingRelease, error: probeError } = await supabase.rpc(
    'guest_order_has_pending_oxygen_release' as never,
    {
      p_order_id: orderId,
      p_tracking_token: trackingToken,
    } as never
  );

  if (probeError) {
    logger.warn({
      message:
        'Guest pending Oxygen release probe failed after order cancellation; background drain remains queued',
      orderId,
      error: probeError,
    });
    return { attempted: false };
  }

  if (hasPendingRelease !== true) {
    return { attempted: false };
  }

  const connection = connectOxygenRuntime();
  if (!connection) {
    logger.error({
      message:
        'Oxygen runtime unavailable after guest order cancellation; booked loan remains queued for reconciliation',
      orderId,
    });
    return {
      attempted: true,
      released: false,
      reason: 'runtime_unavailable',
    };
  }

  try {
    const worker = await connection.worker();
    const result = await runOxygenBookingCancellationBackground({
      worker,
      provider: connection.provider,
      partner: connection.partnerReference,
      environment: connection.environment ?? connection.provider.environment,
      hosts: connection.hosts,
      // runOxygenBookingCancellationBackground requires >= 45s budget headroom.
      deadlineMs: Date.now() + 90_000,
      orderId,
    });
    const released = result.completed > 0 && result.failed === 0;
    return {
      attempted: true,
      released,
      ...(released ? {} : { reason: 'release_failed' as const }),
    };
  } catch (error) {
    logger.error({
      message:
        'Immediate Oxygen booking release failed after guest order cancellation; durable queue remains armed',
      orderId,
      error,
    });
    return {
      attempted: true,
      released: false,
      reason: 'release_failed',
    };
  }
}
