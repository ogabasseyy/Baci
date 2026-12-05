import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '@/types/supabase';
import { syncFinalizedEdgeQuizShards } from './quiz-edge-auto-publish';
import { syncActiveEdgeQuizEventSnapshots } from './quiz-edge-events-snapshot';
import type { QuizSnapshotCache } from './quiz-edge-snapshot-refresh';

const DEFAULT_EDGE_SYNC_BUDGET_MS = 2_500;
const IDLE_EDGE_SYNC_INTERVAL_MS = 15_000;

let activeEdgeSyncPromise: Promise<void> | null = null;
let lastIdleSweepAt: { wallMs: number; monotonicMs: number } | null = null;
let snapshotCache: QuizSnapshotCache = new Map();

export function resetQuizEdgeSweepStateForTests() {
  activeEdgeSyncPromise = null;
  lastIdleSweepAt = null;
  snapshotCache = new Map();
}

/**
 * Runs best-effort edge shard publication and active event snapshot syncs
 * single-flight under a strict wall-clock budget. If a previous run is still
 * settling after timing out, overlapping ticks skip starting another sweep so
 * queries and cursors never pile up or race.
 */
export async function runBestEffortQuizEdgeSync(
  client: SupabaseClient<Database>,
  budgetMs = DEFAULT_EDGE_SYNC_BUDGET_MS,
  { paceIdle = false, force = false } = {}
): Promise<void> {
  if (paceIdle && force) {
    // Detach the old cache even when an overlapping sweep is still settling.
    lastIdleSweepAt = null;
    snapshotCache = new Map();
  }
  if (activeEdgeSyncPromise) return;

  const nowMs = Date.now();
  if (
    paceIdle &&
    lastIdleSweepAt !== null &&
    nowMs >= lastIdleSweepAt.wallMs &&
    nowMs - lastIdleSweepAt.wallMs < IDLE_EDGE_SYNC_INTERVAL_MS &&
    performance.now() - lastIdleSweepAt.monotonicMs < IDLE_EDGE_SYNC_INTERVAL_MS
  )
    return;

  const startedAt = performance.now();
  const deadlineMs = nowMs + budgetMs;
  const cache = paceIdle ? snapshotCache : undefined;
  if (paceIdle) lastIdleSweepAt = null;
  const syncRun = Promise.allSettled([
    syncFinalizedEdgeQuizShards(client, { deadlineMs }),
    syncActiveEdgeQuizEventSnapshots(client, {
      deadlineMs,
      snapshotCache: cache,
    }),
  ]).then((results) => {
    const finishedAt = Date.now();
    const finishedAtMonotonic = performance.now();
    if (
      cache === snapshotCache &&
      finishedAt >= nowMs &&
      finishedAt < deadlineMs &&
      finishedAtMonotonic - startedAt < budgetMs &&
      results.every(
        (result) => result.status === 'fulfilled' && result.value.idle
      )
    )
      lastIdleSweepAt = {
        wallMs: finishedAt,
        monotonicMs: finishedAtMonotonic,
      };
  });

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
