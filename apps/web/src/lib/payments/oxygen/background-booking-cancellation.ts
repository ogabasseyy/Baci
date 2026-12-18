import 'server-only';
import { z } from 'zod';
import {
  oxygenProviderContextSchema,
  oxygenProviderStateSchema,
} from '@/schemas/oxygen-runtime';
import {
  bookingCancellationCompletionDeadlineMs,
  withBookingCancellationDeadline,
  withBookingCancellationDeadlineProvider,
} from './background-booking-cancellation-deadline';
import { oxygenLocalValidationDiagnostic } from './local-validation-diagnostic';
import { type OxygenProvider, OxygenProviderFailure } from './provider';
import { recordOxygenFailure } from './record-failure';
import {
  executeOxygenAction,
  OxygenPaidBookingRequiresReconciliationError,
} from './runtime-executor';
import { trackOxygenExecution } from './runtime-failure';
import { type OxygenRuntimeRpc, oxygenRuntimeRpc } from './runtime-service';

const command = { action: 'cancel_booking' } as const;
const claimSchema = z.object({
  workflowId: z.uuid(),
  orderId: z.uuid(),
  commandId: z.uuid(),
  version: z.number().int(),
  status: z.string(),
});
const claimContextSchema = z.object({
  context: oxygenProviderContextSchema,
});

type Options = {
  worker: OxygenRuntimeRpc;
  provider: OxygenProvider;
  partner: string;
  environment: 'staging' | 'production';
  hosts: ReadonlySet<string>;
  deadlineMs: number;
  orderId?: string;
};

async function queueRpc(
  { worker, partner, environment, deadlineMs }: Options,
  operation: string,
  payload: Record<string, unknown> = {},
  rpcDeadlineMs = deadlineMs
) {
  const { data, error } = await withBookingCancellationDeadline(
    () =>
      worker.rpc('oxygen_booking_cancellation_background', {
        p_operation: operation,
        p_partner: partner,
        p_environment: environment,
        p_payload: payload,
      }),
    rpcDeadlineMs
  );
  if (error) throw new Error('Oxygen booking cancellation queue unavailable');
  return data;
}

async function releaseBooking(
  options: Options,
  item: z.infer<typeof claimSchema>
): Promise<boolean> {
  const { worker, partner, environment, hosts, provider, deadlineMs } = options;
  const { commandId, workflowId } = item;
  const startedAt = Date.now();
  let context: z.infer<typeof claimContextSchema>['context'];
  try {
    const raw = await withBookingCancellationDeadline(
      () => oxygenRuntimeRpc(worker, 'claim', commandId, { commandId }),
      deadlineMs
    );
    if (raw === null) return false;
    ({ context } = claimContextSchema.parse(raw));
    if (
      context.workflowId !== workflowId ||
      context.partnerReference !== partner ||
      context.environment !== environment
    ) {
      throw new Error('Oxygen booking cancellation binding mismatch');
    }
  } catch (claimFailure) {
    // Only mark `reconciliationRequired: true` if we confirm the claim had moved
    // the runtime command to `executing` and recover it to `indeterminate`; if
    // the claim rejected cleanly before committing, keep the job retryable.
    const cleanupDeadlineMs =
      bookingCancellationCompletionDeadlineMs(deadlineMs);
    const diagnostic = oxygenLocalValidationDiagnostic(
      claimFailure,
      null,
      undefined,
      startedAt,
      true
    );
    let claimRecoveredToIndeterminate = false;
    try {
      await withBookingCancellationDeadline(
        () =>
          recordOxygenFailure(
            worker,
            commandId,
            workflowId,
            'reconciliation_required',
            'indeterminate',
            diagnostic
          ),
        cleanupDeadlineMs
      );
      claimRecoveredToIndeterminate = true;
    } catch {
      // Claim either never committed (`queued`) or persistence timed out.
    }
    await queueRpc(
      options,
      'finish',
      {
        workflowId,
        outcome: 'failed',
        reconciliationRequired: claimRecoveredToIndeterminate,
        error:
          claimFailure instanceof Error
            ? claimFailure.message
            : String(claimFailure),
      },
      cleanupDeadlineMs
    );
    return false;
  }
  const scopedProvider =
    provider.forCommand?.(worker, workflowId, commandId) ?? provider;
  const execution = trackOxygenExecution(
    withBookingCancellationDeadlineProvider(scopedProvider, deadlineMs)
  );
  let result: Awaited<ReturnType<typeof executeOxygenAction>>;
  try {
    result = await executeOxygenAction(
      context,
      command,
      execution.provider,
      hosts
    );
    result.state = oxygenProviderStateSchema.parse(result.state);
  } catch (failure) {
    // Allow brief bounded cleanup if the provider call just consumed the
    // slice, while capping hanging failure RPCs so callback headroom holds.
    const cleanupDeadlineMs =
      bookingCancellationCompletionDeadlineMs(deadlineMs);
    const fundedBooking =
      failure instanceof OxygenPaidBookingRequiresReconciliationError;
    const reconciliationRequired = execution.uncertain() || fundedBooking;
    const diagnostic =
      failure instanceof OxygenProviderFailure && failure.diagnostic
        ? failure.diagnostic
        : oxygenLocalValidationDiagnostic(
            failure,
            execution.operation(),
            execution.responseMetadata(),
            startedAt,
            execution.uncertain()
          );
    const recordFailurePromise = withBookingCancellationDeadline(
      () =>
        recordOxygenFailure(
          worker,
          commandId,
          workflowId,
          reconciliationRequired ? 'reconciliation_required' : context.stage,
          reconciliationRequired ? 'indeterminate' : 'failed',
          diagnostic
        ),
      cleanupDeadlineMs
    );
    const flagPaidPromise = fundedBooking
      ? queueRpc(
          options,
          'flag_paid_booking',
          {
            workflowId,
            setupComplete: failure.setupCompleted,
          },
          cleanupDeadlineMs
        ).catch(() => undefined)
      : Promise.resolve();
    const [recordFailureOutcome] = await Promise.allSettled([
      recordFailurePromise,
      flagPaidPromise,
    ]);
    const recordFailureError =
      recordFailureOutcome.status === 'rejected'
        ? recordFailureOutcome.reason
        : undefined;
    if (reconciliationRequired || recordFailureError === undefined) {
      try {
        await queueRpc(
          options,
          'finish',
          {
            workflowId,
            outcome: 'failed',
            reconciliationRequired,
            ...(fundedBooking
              ? { funded: true, setupComplete: failure.setupCompleted }
              : {}),
            error: failure instanceof Error ? failure.message : String(failure),
          },
          cleanupDeadlineMs
        );
      } catch (finishError) {
        if (recordFailureError === undefined) {
          throw finishError;
        }
      }
    }
    if (recordFailureError !== undefined) {
      throw recordFailureError;
    }
    return false;
  }
  const persistDeadlineMs = bookingCancellationCompletionDeadlineMs(deadlineMs);
  await withBookingCancellationDeadline(
    () =>
      oxygenRuntimeRpc(worker, 'finish', commandId, {
        commandId,
        outcome: 'succeeded',
        ...result,
      }),
    persistDeadlineMs
  );
  await queueRpc(
    options,
    'finish',
    {
      workflowId,
      outcome: 'completed',
    },
    persistDeadlineMs
  );
  return true;
}

/**
 * Drains durable pending Oxygen booking cancellation jobs created when a
 * customer cancels an unpaid booked/approval_required order and the immediate
 * provider release fails transiently or is interrupted.
 */
export async function runOxygenBookingCancellationBackground(
  options: Options
): Promise<{ completed: number; failed: number }> {
  const hasTime = () => options.deadlineMs - Date.now() >= 45_000;
  const maxClaims = options.orderId ? 1 : 2;
  const claimPayload = options.orderId ? { orderId: options.orderId } : {};
  let completed = 0;
  let failed = 0;
  for (let count = 0; count < maxClaims && hasTime(); count++) {
    const item = claimSchema
      .nullable()
      .parse(await queueRpc(options, 'claim', claimPayload));
    if (!item) break;
    if (await releaseBooking(options, item)) {
      completed++;
    } else {
      failed++;
    }
  }
  return { completed, failed };
}
