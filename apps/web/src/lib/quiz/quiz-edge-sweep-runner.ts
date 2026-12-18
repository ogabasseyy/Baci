import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '@/types/supabase';
import { syncFinalizedEdgeQuizShards } from './quiz-edge-auto-publish';
import { syncActiveEdgeQuizEventSnapshots } from './quiz-edge-events-snapshot';
import type { QuizSnapshotCache } from './quiz-edge-snapshot-refresh';

const DEFAULT_EDGE_SYNC_BUDGET_MS = 6_000;

let activeEdgeSyncPromise: Promise<{ pending: boolean }> | null = null;
let snapshotCache: QuizSnapshotCache = new Map();

export function resetQuizEdgeSweepStateForTests() {
  activeEdgeSyncPromise = null;
  snapshotCache = new Map();
}

/**
 * Runs best-effort edge shard publication and active event snapshot syncs
 * single-flight under a strict wall-clock budget. If a previous run is still
 * settling after timing out, overlapping ticks skip starting another sweep so
 * queries and cursors never pile up or race.
 */
export function runBestEffortQuizEdgeSync(
  client: SupabaseClient<Database>,
  budgetMs = DEFAULT_EDGE_SYNC_BUDGET_MS,
  {
    fetchImpl,
    publicationSecret,
    reuseSnapshots = false,
    force = false,
    keepAlive,
  }: {
    fetchImpl?: typeof fetch;
    publicationSecret?: string;
    reuseSnapshots?: boolean;
    force?: boolean;
    keepAlive?: (completion: Promise<unknown>) => void;
  } = {}
): Promise<{ pending: boolean }> {
  if (reuseSnapshots && force) {
    // Detach the old cache even when an overlapping sweep is still settling.
    snapshotCache = new Map();
  }
  if (activeEdgeSyncPromise) {
    keepAlive?.(activeEdgeSyncPromise);
    return Promise.resolve({ pending: true });
  }

  const deadlineMs = Date.now() + budgetMs;
  const syncRun = Promise.allSettled([
    syncFinalizedEdgeQuizShards(client, {
      deadlineMs,
      fetchImpl,
      publicationSecret,
    }),
    syncActiveEdgeQuizEventSnapshots(client, {
      deadlineMs,
      fetchImpl,
      publicationSecret,
      snapshotCache: reuseSnapshots ? snapshotCache : undefined,
    }),
  ]).then((results) => ({
    pending: results.some(
      (result) => result.status === 'rejected' || result.value?.pending === true
    ),
  }));

  const trackedSync = syncRun.finally(() => {
    if (activeEdgeSyncPromise === trackedSync) {
      activeEdgeSyncPromise = null;
    }
  });
  activeEdgeSyncPromise = trackedSync;
  keepAlive?.(trackedSync);

  let edgeSyncTimer: ReturnType<typeof setTimeout> | undefined;
  return Promise.race([
    activeEdgeSyncPromise,
    new Promise<{ pending: boolean }>((resolve) => {
      edgeSyncTimer = setTimeout(() => resolve({ pending: true }), budgetMs);
    }),
  ]).finally(() => {
    if (edgeSyncTimer !== undefined) clearTimeout(edgeSyncTimer);
  });
}
