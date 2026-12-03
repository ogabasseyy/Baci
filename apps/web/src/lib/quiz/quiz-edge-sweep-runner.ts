import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '@/types/supabase';
import { syncFinalizedEdgeQuizShards } from './quiz-edge-auto-publish';
import { syncActiveEdgeQuizEventSnapshots } from './quiz-edge-events-snapshot';

const DEFAULT_EDGE_SYNC_BUDGET_MS = 2_500;

let activeEdgeSyncPromise: Promise<void> | null = null;

export function resetQuizEdgeSweepStateForTests() {
  activeEdgeSyncPromise = null;
}

/**
 * Runs best-effort edge shard publication and active event snapshot syncs
 * single-flight under a strict wall-clock budget. If a previous run is still
 * settling after timing out, overlapping ticks skip starting another sweep so
 * queries and cursors never pile up or race.
 */
export async function runBestEffortQuizEdgeSync(
  client: SupabaseClient<Database>,
  budgetMs = DEFAULT_EDGE_SYNC_BUDGET_MS
): Promise<void> {
  if (activeEdgeSyncPromise) return;

  const deadlineMs = Date.now() + budgetMs;
  const syncRun = Promise.allSettled([
    syncFinalizedEdgeQuizShards(client, { deadlineMs }),
    syncActiveEdgeQuizEventSnapshots(client, { deadlineMs }),
  ]).then(() => undefined);

  const trackedSync = syncRun.finally(() => {
    if (activeEdgeSyncPromise === trackedSync) {
      activeEdgeSyncPromise = null;
    }
  });
  activeEdgeSyncPromise = trackedSync;

  let edgeSyncTimer: ReturnType<typeof setTimeout> | undefined;
  await Promise.race([
    activeEdgeSyncPromise,
    new Promise<void>((resolve) => {
      edgeSyncTimer = setTimeout(resolve, budgetMs);
    }),
  ]).finally(() => {
    if (edgeSyncTimer !== undefined) clearTimeout(edgeSyncTimer);
  });
}
