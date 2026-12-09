import 'dotenv/config';
import process from 'node:process';
import { pathToFileURL } from 'node:url';
import { runOxygenBookingCancellationBackground } from '@/lib/payments/oxygen/background-booking-cancellation';
import { runOxygenEligibilityBackground } from '@/lib/payments/oxygen/background-eligibility';
import { OXYGEN_CALLBACK_MIN_REMAINING_MS } from '@/lib/payments/oxygen/reconciliation-budget';
import { readOxygenCallbackBacklog } from '@/lib/payments/oxygen/runtime-callback-backlog';
import { connectOxygenRuntime } from '@/lib/payments/oxygen/runtime-connection';
import { reconcileOxygenCallbacks } from '@/lib/payments/oxygen/runtime-reconciliation';

const WORKER_TIMEOUT_MS = 300_000;
const BACKLOG_ALERT_AGE_SECONDS = 15 * 60;

export async function runOxygenCallbackReconciliationCli(): Promise<number> {
  const callbacks = process.env.OXYGEN_CALLBACK_DRAIN_ENABLED === 'true';
  const eligibility = process.env.OXYGEN_ELIGIBILITY_BACKGROUND_ENABLED === 'true';
  const bookingCancellation =
    process.env.OXYGEN_BOOKING_CANCELLATION_DRAIN_ENABLED === 'true' ||
    callbacks ||
    eligibility;
  if (!callbacks && !eligibility && !bookingCancellation) {
    console.log(JSON.stringify({ enabled: false }));
    return 0;
  }

  const deadlineMs = Date.now() + WORKER_TIMEOUT_MS;
  const connection = connectOxygenRuntime();
  if (!connection) {
    throw new Error('Oxygen runtime unavailable');
  }

  const worker = await connection.worker();
  const callbackReserveMs = OXYGEN_CALLBACK_MIN_REMAINING_MS + 10_000;
  let backgroundFailed = false;
  if (bookingCancellation) {
    try {
      await runOxygenBookingCancellationBackground({
        worker,
        provider: connection.provider,
        partner: connection.partnerReference,
        environment: connection.environment,
        hosts: connection.hosts,
        deadlineMs: callbacks
          ? deadlineMs - callbackReserveMs
          : eligibility
            ? deadlineMs - 120_000
            : deadlineMs,
      });
    } catch {
      console.error(
        JSON.stringify({ error: 'Oxygen booking cancellation worker failed' })
      );
      backgroundFailed = true;
    }
  }
  let callbackError: unknown;
  let backlogAlert = false;
  if (callbacks) {
    try {
      await reconcileOxygenCallbacks(
        worker,
        connection.provider,
        connection.partnerReference,
        connection.hosts,
        async (workflow, callbackId, retryKey) => {
          await connection.reconcilePaymentCallback(
            worker,
            workflow,
            callbackId,
            retryKey
          );
        },
        undefined,
        { deadlineMs }
      );

      const backlog = await readOxygenCallbackBacklog(
        worker,
        connection.partnerReference
      );
      if ((backlog.oldestAgeSeconds ?? 0) >= BACKLOG_ALERT_AGE_SECONDS) {
        console.error(
          JSON.stringify({
            error: 'Callback backlog requires attention',
            code: 'oxygen_callback_backlog',
            backlog,
          })
        );
        backlogAlert = true;
      } else {
        console.log(JSON.stringify({ enabled: true, backlog }));
      }
    } catch (error) {
      callbackError = error;
    }
  }
  // Eligibility runs after callbacks so background eligibility scans never
  // consume callback headroom before reconcileOxygenCallbacks executes.
  if (eligibility) {
    try {
      await runOxygenEligibilityBackground({
        worker,
        provider: connection.provider,
        partner: connection.partnerReference,
        environment: connection.environment,
        hosts: connection.hosts,
        deadlineMs,
      });
    } catch {
      console.error(JSON.stringify({ error: 'Oxygen eligibility worker failed' }));
      backgroundFailed = true;
    }
  }
  if (callbackError) {
    throw callbackError;
  }
  if (!callbacks) return backgroundFailed ? 1 : 0;
  return backlogAlert || backgroundFailed ? 1 : 0;
}

const currentFile = process.argv[1]
  ? pathToFileURL(process.argv[1]).href
  : null;

if (import.meta.url === currentFile) {
  runOxygenCallbackReconciliationCli()
    .then((exitCode) => {
      process.exitCode = exitCode;
    })
    .catch((error: unknown) => {
      console.error(
        error instanceof Error ? error.stack || error.message : error
      );
      process.exitCode = 1;
    });
}
