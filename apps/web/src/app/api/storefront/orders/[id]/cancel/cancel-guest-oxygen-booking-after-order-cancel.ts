import type { SupabaseClient } from '@supabase/supabase-js';
import { after } from 'next/server';
import { logger } from '@/lib/logger';
import { runOxygenBookingCancellationBackground } from '@/lib/payments/oxygen/background-booking-cancellation';
import { connectOxygenRuntime } from '@/lib/payments/oxygen/runtime-connection';

export type GuestPostCancelOxygenResult =
  | { scheduled: false }
  | { scheduled: true };

async function runScopedGuestBookingRelease(orderId: string): Promise<void> {
  const connection = connectOxygenRuntime();
  if (!connection) {
    logger.error({
      message:
        'Oxygen runtime unavailable after guest order cancellation; booked loan remains queued for reconciliation',
      orderId,
    });
    return;
  }

  try {
    const worker = await connection.worker();
    await runOxygenBookingCancellationBackground({
      worker,
      provider: connection.provider,
      partner: connection.partnerReference,
      environment: connection.environment ?? connection.provider.environment,
      hosts: connection.hosts,
      // runOxygenBookingCancellationBackground requires >= 45s budget headroom.
      deadlineMs: Date.now() + 90_000,
      orderId,
    });
  } catch (error) {
    logger.error({
      message:
        'Post-response Oxygen booking release failed after guest order cancellation; durable queue remains armed',
      orderId,
      error,
    });
  }
}

/**
 * Confirms via a token-gated anon SQL probe whether a cancelled guest Oxygen
 * order has a pending `booking_cancellation_jobs` row, then schedules the
 * scoped worker release via Next.js `after()` so the HTTP response returns
 * immediately once Postgres commits the cancellation. If `after()` is
 * unavailable outside a request scope, dispatches best-effort asynchronously
 * while the durable queue row remains armed for background drain.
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
    return { scheduled: false };
  }

  if (hasPendingRelease !== true) {
    return { scheduled: false };
  }

  try {
    after(() => runScopedGuestBookingRelease(orderId));
  } catch {
    void runScopedGuestBookingRelease(orderId);
  }

  return { scheduled: true };
}
