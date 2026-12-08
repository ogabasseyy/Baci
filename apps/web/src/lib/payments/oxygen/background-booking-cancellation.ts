import 'server-only';
import { z } from 'zod';
import {
  oxygenProviderContextSchema,
  oxygenProviderStateSchema,
} from '@/schemas/oxygen-runtime';
import { oxygenLocalValidationDiagnostic } from './local-validation-diagnostic';
import { type OxygenProvider, OxygenProviderFailure } from './provider';
import { recordOxygenFailure } from './record-failure';
import { executeOxygenAction } from './runtime-executor';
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
  { worker, partner, environment }: Options,
  operation: string,
  payload: Record<string, unknown> = {}
) {
  const { data, error } = await worker.rpc(
    'oxygen_booking_cancellation_background',
    {
      p_operation: operation,
      p_partner: partner,
      p_environment: environment,
      p_payload: payload,
    }
  );
  if (error) throw new Error('Oxygen booking cancellation queue unavailable');
  return data;
}

async function callWithDeadline(
  source: OxygenProvider,
  operation: Parameters<OxygenProvider['call']>[0],
  input: Parameters<OxygenProvider['call']>[1],
  deadlineMs: number
): Promise<unknown> {
  const remainingMs = deadlineMs - Date.now();
  if (remainingMs <= 0) {
    throw new Error('Oxygen booking cancellation deadline exceeded');
  }
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeoutPromise = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      reject(new Error('Oxygen booking cancellation deadline exceeded'));
    }, remainingMs);
    timer.unref?.();
  });
  try {
    return await Promise.race([source.call(operation, input), timeoutPromise]);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

function withDeadlineProvider(
  source: OxygenProvider,
  deadlineMs: number
): OxygenProvider {
  return {
    environment: source.environment,
    ...(source.responseMetadata
      ? { responseMetadata: () => source.responseMetadata?.() }
      : {}),
    call(operation, input) {
      return callWithDeadline(source, operation, input, deadlineMs);
    },
  };
}

async function releaseBooking(
  options: Options,
  item: z.infer<typeof claimSchema>
): Promise<boolean> {
  const { worker, partner, environment, hosts, provider } = options;
  const { commandId, workflowId } = item;
  const raw = await oxygenRuntimeRpc(worker, 'claim', commandId, { commandId });
  if (raw === null) return false;
  const { context } = claimContextSchema.parse(raw);
  if (
    context.workflowId !== workflowId ||
    context.partnerReference !== partner ||
    context.environment !== environment
  ) {
    throw new Error('Oxygen booking cancellation binding mismatch');
  }
  const scopedProvider =
    provider.forCommand?.(worker, workflowId, commandId) ?? provider;
  const execution = trackOxygenExecution(
    withDeadlineProvider(scopedProvider, options.deadlineMs)
  );
  const startedAt = Date.now();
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
    const reconciliationRequired = execution.uncertain();
    const diagnostic =
      failure instanceof OxygenProviderFailure && failure.diagnostic
        ? failure.diagnostic
        : oxygenLocalValidationDiagnostic(
            failure,
            execution.operation(),
            execution.responseMetadata(),
            startedAt,
            reconciliationRequired
          );
    await recordOxygenFailure(
      worker,
      commandId,
      workflowId,
      reconciliationRequired ? 'reconciliation_required' : context.stage,
      reconciliationRequired ? 'indeterminate' : 'failed',
      diagnostic
    );
    await queueRpc(options, 'finish', {
      workflowId,
      outcome: 'failed',
      reconciliationRequired,
      error: failure instanceof Error ? failure.message : String(failure),
    });
    return false;
  }
  await oxygenRuntimeRpc(worker, 'finish', commandId, {
    commandId,
    outcome: 'succeeded',
    ...result,
  });
  await queueRpc(options, 'finish', {
    workflowId,
    outcome: 'completed',
  });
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
