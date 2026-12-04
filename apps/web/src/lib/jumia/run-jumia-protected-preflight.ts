import 'server-only';

import { getCronSecret, getJumiaAuthorizationEncryptionKey } from '@/env';
import { hasValidCronSecret } from '@/lib/cron-secret-auth';
import { createJumiaPreflightCredentialPreparation } from './jumia-preflight-credential-preparation';
import { createJumiaPreflightCredentialRpc } from './jumia-preflight-credential-rpc';
import { runJumiaPreflightProofJob } from './run-jumia-preflight-proof-job';
import { runJumiaPreflightTick } from './run-jumia-preflight-tick';

type ProofJob = typeof runJumiaPreflightProofJob;
type Tick = typeof runJumiaPreflightTick;
type Input = Parameters<ProofJob>[0];
type Result = Awaited<ReturnType<ProofJob> | ReturnType<Tick>>;
type Send = Parameters<
  typeof createJumiaPreflightCredentialPreparation
>[0]['send'];
type Local = Readonly<{ send: Send }> &
  (
    | Readonly<{ mode: 'page' | 'accepted-proof' }>
    | Readonly<{
        mode: 'enrollment';
        selectEnrollmentIntegrationId: () => string | null;
      }>
  );

const MAX_TIMER_MS = 2_147_483_647;

function authenticateScheduler(headers: Headers): boolean {
  try {
    const secret = getCronSecret();
    return Boolean(secret?.trim()) && hasValidCronSecret(headers, secret);
  } catch {
    return false;
  }
}

/** Dormant; only a trusted server caller can supply a mode and exact sender. */
export function runJumiaProtectedPreflight(
  input: Input,
  local?: Local
): Promise<Result> {
  if (!local || typeof local !== 'object') {
    return Promise.resolve({ kind: 'disabled' });
  }
  const { mode } = local;
  if (mode !== 'page' && mode !== 'accepted-proof' && mode !== 'enrollment') {
    return Promise.resolve({ kind: 'disabled' });
  }

  const { environment } = input;
  if (environment !== 'staging' && environment !== 'production') {
    return Promise.resolve({ kind: 'unavailable' });
  }
  const { deadline, signal } = input.budget ?? {};
  const now = performance.now();
  if (
    !(signal instanceof AbortSignal) ||
    signal.aborted ||
    !Number.isFinite(now) ||
    now < 0 ||
    !Number.isFinite(deadline) ||
    deadline <= now ||
    deadline - now > MAX_TIMER_MS
  ) {
    return Promise.resolve({ kind: 'interrupted' });
  }

  const { headers } = input;
  if (!authenticateScheduler(headers)) {
    return Promise.resolve({ kind: 'unauthorized' });
  }

  try {
    const { send } = local;
    if (typeof send !== 'function') {
      return Promise.resolve({ kind: 'unavailable' });
    }
    const selectEnrollmentIntegrationId =
      mode === 'enrollment' ? local.selectEnrollmentIntegrationId : undefined;
    if (
      mode === 'enrollment' &&
      typeof selectEnrollmentIntegrationId !== 'function'
    ) {
      return Promise.resolve({ kind: 'unavailable' });
    }
    const reader = createJumiaPreflightCredentialRpc(headers);
    if (!reader) return Promise.resolve({ kind: 'unavailable' });
    const { prepareObservation, preparePage } =
      createJumiaPreflightCredentialPreparation({
        readObservation: reader.readObservation,
        readClaim: reader.readClaim,
        // The preparer opens this only after validating the exact scoped row.
        getEncryptionKey: getJumiaAuthorizationEncryptionKey,
        send,
      });
    const task = { headers, environment, budget: { deadline, signal } };
    if (mode === 'page') return runJumiaPreflightTick({ ...task, preparePage });

    return runJumiaPreflightProofJob(task, {
      isEnabled: () => true,
      selectMode: () => {
        if (mode === 'accepted-proof') {
          return Promise.resolve({ kind: 'accepted-proof' });
        }
        const integrationId = selectEnrollmentIntegrationId?.();
        return Promise.resolve(
          integrationId ? { kind: 'enrollment', integrationId } : null
        );
      },
      prepareObservation,
    });
  } catch {
    return Promise.resolve({ kind: 'unavailable' });
  }
}
