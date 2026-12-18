import type { SupabaseClient } from '@supabase/supabase-js';
import { after } from 'next/server';
import { logger } from '@/lib/logger';
import { runOxygenBookingCancellationBackground } from '@/lib/payments/oxygen/background-booking-cancellation';
import { connectOxygenRuntime } from '@/lib/payments/oxygen/runtime-connection';

export type GuestPostCancelOxygenResult = { scheduled: true };

const GUEST_PROBE_TIMEOUT_MS = 5_000;

async function hasPendingGuestOxygenRelease(
  supabase: Pick<SupabaseClient, 'rpc'>,
  orderId: string,
  trackingToken: string
): Promise<boolean> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const rpcPromise = Promise.resolve(
      supabase.rpc(
        'guest_order_has_pending_oxygen_release' as never,
        {
          p_order_id: orderId,
          p_tracking_token: trackingToken,
        } as never
      )
    );
    const timeoutPromise = new Promise<{
      data: null;
      error: { message: string };
    }>((resolve) => {
      timer = setTimeout(
        () => resolve({ data: null, error: { message: 'probe_timeout' } }),
        GUEST_PROBE_TIMEOUT_MS
      );
      timer.unref?.();
    });
    const { data: hasPendingRelease, error: probeError } = await Promise.race([
      rpcPromise,
      timeoutPromise,
    ]);
    if (probeError) {
      logger.warn({
        message:
          'Guest pending Oxygen release probe failed after order cancellation; background drain remains queued',
        orderId,
        error: probeError,
      });
      return false;
    }
    return hasPendingRelease === true;
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

async function runScopedGuestBookingRelease(
  supabase: Pick<SupabaseClient, 'rpc'>,
  orderId: string,
  trackingToken: string
): Promise<void> {
  try {
    const hasPendingRelease = await hasPendingGuestOxygenRelease(
      supabase,
      orderId,
      trackingToken
    );
    if (!hasPendingRelease) {
      return;
    }

    const connection = connectOxygenRuntime();
    if (!connection) {
      logger.error({
        message:
          'Oxygen runtime unavailable after guest order cancellation; booked loan remains queued for reconciliation',
        orderId,
      });
      return;
    }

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
 * Schedules post-response confirmation and scoped Oxygen booking release inside
 * Next.js `after()` so the committed cancellation response returns immediately
 * even if the release probe or provider stalls; the durable
 * `booking_cancellation_jobs` row remains armed for background retry.
 */
export function cancelGuestOxygenBookingAfterOrderCancel(
  supabase: Pick<SupabaseClient, 'rpc'>,
  orderId: string,
  trackingToken: string
): GuestPostCancelOxygenResult {
  try {
    after(() => runScopedGuestBookingRelease(supabase, orderId, trackingToken));
  } catch {
    void runScopedGuestBookingRelease(supabase, orderId, trackingToken);
  }

  return { scheduled: true };
}
