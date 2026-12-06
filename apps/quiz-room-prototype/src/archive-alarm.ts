import { ArchiveWinnerIneligibleError } from './archive-winner-ineligible-error';

export interface ArchiveRetry {
  failures: number;
  retryAtMs: number | null;
  reason?: string;
}

// Store only Worker-owned diagnostic messages. Provider and storage exceptions
// may include object keys, request data, or other private values.
const SAFE_RETRY_REASONS = new Set([
  'Archive chain mismatch',
  'Archive settlement bindings unavailable',
  'Archive settlement publication version changed',
  'Archive settlement conflicts with origin activation',
  'Archive publication is not ready for activation',
  'Invalid archive activation privacy page',
  'Invalid archive activation privacy seal',
  'Invalid archive publication receipt',
  'Archive settlement step changed',
  'Expected room archive missing',
  'Failed to mark archive results materialized',
  'Failed to write result shard',
  'Invalid archive part',
  'Invalid archive root',
  'Invalid candidate continuation',
  'Invalid archive participant count',
  'Invalid signed room seal',
  'Invalid settlement response',
  'Missing archived event identity',
  'Missing sealed archive',
  'Repeated exclusion cursor',
  'Room archive checksum mismatch',
  'Room archive identity disagrees with the origin event',
  'Room archive object exceeds size limit',
  'Room archive part checksum mismatch',
  'Room archive seal disagrees with the coordinator',
]);
const SAFE_RPC_FAILURE =
  /^Settlement RPC failed: (activate_quiz_edge_archive_v3|commit_quiz_archive_publication_v3|get_quiz_edge_reconciliation_status_v2|read_quiz_archive_activation_privacy_v3|read_quiz_edge_exclusions_v3|seal_quiz_archive_activation_privacy_v3|settle_quiz_edge_candidates_v3) [1-5][0-9]{2}$/;

interface ArchiveAlarm {
  clock: () => number;
  pending: () => boolean;
  step: () => Promise<void>;
  loadRetry: () => Promise<ArchiveRetry | undefined>;
  saveRetry: (value: ArchiveRetry | undefined) => Promise<void>;
  schedule: (at: number) => Promise<void>;
}

export async function resumeArchiveActivation(
  deps: Pick<ArchiveAlarm, 'clock' | 'loadRetry' | 'saveRetry' | 'schedule'>,
  reason: 'operator' | 'cancelled' = 'operator'
): Promise<void> {
  const retry = await deps.loadRetry();
  if (!retry) return;
  if (
    reason === 'operator' &&
    retry.retryAtMs !== null &&
    retry.reason !== ArchiveWinnerIneligibleError.reason
  )
    return;
  await deps.schedule(deps.clock());
  await deps.saveRetry(undefined);
}

export async function continueArchiveSettlement(
  deps: ArchiveAlarm
): Promise<void> {
  const retry = await deps.loadRetry();
  if (retry?.retryAtMs === null) return;
  if (retry && deps.clock() < retry.retryAtMs) {
    await deps.schedule(retry.retryAtMs);
    return;
  }
  let completed = 0;
  try {
    const deadline = deps.clock() + 2000;
    while (completed < 4 && deps.pending() && deps.clock() < deadline) {
      await deps.step();
      completed++;
    }
  } catch (error) {
    const failures = Math.min(10, (retry?.failures ?? 0) + 1);
    if (error instanceof ArchiveWinnerIneligibleError) {
      const retryAtMs =
        error.retryAfterMs === undefined
          ? null
          : Math.max(error.retryAfterMs, deps.clock() + 1_000);
      await deps.saveRetry({ failures, retryAtMs, reason: error.message });
      if (retryAtMs !== null) await deps.schedule(retryAtMs);
      return;
    }
    const retryAtMs =
      deps.clock() + Math.min(300_000, 1000 * 2 ** (failures - 1));
    const message = error instanceof Error ? error.message : '';
    const reason =
      SAFE_RETRY_REASONS.has(message) || SAFE_RPC_FAILURE.test(message)
        ? message
        : 'Archive settlement step failed';
    await deps.saveRetry({ failures, retryAtMs, reason });
    await deps.schedule(retryAtMs);
    return;
  }
  if (retry) await deps.saveRetry(undefined);
  if (deps.pending()) await deps.schedule(deps.clock());
}
