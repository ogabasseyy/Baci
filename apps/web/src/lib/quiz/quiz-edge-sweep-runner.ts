import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '@/types/supabase';
import { syncFinalizedEdgeQuizShards } from './quiz-edge-auto-publish';
import { syncActiveEdgeQuizEventSnapshots } from './quiz-edge-events-snapshot';
import type { QuizSnapshotCache } from './quiz-edge-snapshot-refresh';

const DEFAULT_EDGE_SYNC_BUDGET_MS = 2_500;
const PENDING = { pending: true };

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
  { reuseSnapshots = false, force = false } = {}
): Promise<{ pending: boolean }> {
  if (reuseSnapshots && force) {
    // Detach the old cache even when an overlapping sweep is still settling.
    snapshotCache = new Map();
  }
  if (activeEdgeSyncPromise) return Promise.resolve(PENDING);

  const deadlineMs = Date.now() + budgetMs;
  const syncRun = Promise.allSettled([
    syncFinalizedEdgeQuizShards(client, { deadlineMs }),
    syncActiveEdgeQuizEventSnapshots(client, {
      deadlineMs,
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

  let edgeSyncTimer: ReturnType<typeof setTimeout> | undefined;
  return Promise.race([
    activeEdgeSyncPromise,
    new Promise<{ pending: boolean }>((resolve) => {
      edgeSyncTimer = setTimeout(() => resolve(PENDING), budgetMs);
    }),
  ]).finally(() => {
    if (edgeSyncTimer !== undefined) clearTimeout(edgeSyncTimer);
  });
}
