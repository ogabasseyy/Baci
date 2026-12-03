import type { QuizControlStateSnapshot, QuizRoomSealMode } from './contracts';
import type { CoordinatorStateSnapshot } from './coordinator';
import type { RoomStorageBackend } from './sqlite-adapter';

const LIFECYCLE_REFRESH_INTERVAL_MS = 30_000;
const LIFECYCLE_POST_CLOSE_GRACE_MS = 2_000;
const LIFECYCLE_BATCH_CONTINUE_DELAY_MS = 1_000;
const LIFECYCLE_RETRY_BASE_MS = 15_000;
const LIFECYCLE_RETRY_MAX_MS = 300_000;
const LIFECYCLE_MAX_ROOMS_PER_SWEEP = 32;

interface CoordinatorLifecycleDeps {
  storage: RoomStorageBackend;
  ensureSchemaSync: () => void;
  getControlState: (eventId: string) => QuizControlStateSnapshot | null;
  refreshControlStateFreshness: (
    eventId: string,
    updatedAtMs: number
  ) => QuizControlStateSnapshot;
  sweepClose: (params: {
    eventId: string;
    nowMs?: number;
    mode?: QuizRoomSealMode;
    maxRoomsPerSweep?: number;
  }) => Promise<CoordinatorStateSnapshot>;
}

/**
 * Alarm-driven lifecycle driver for `EventCoordinatorEngine`:
 * - Keeps control-state fresh (<60s bound via 30s cadence) while uncancelled
 *   events are before `endsAtMs` (`EventCoordinatorDO` is the edge
 *   control-state authority; mutations are pushed via
 *   `/api/quiz/admin/control-state`, and rooms fail closed when unreachable).
 * - Runs bounded `sweepClose` batches (`maxRoomsPerSweep = 32`) once
 *   `nowMs >= endsAtMs` (using `scheduled_ends_at`) or an early cancellation /
 *   close has started (`persisted_close_at_ms IS NOT NULL`, `seal_mode =
 *   'cancelled'`, or `cancelledEvents[eventId]` is set).
 * - Continues untouched rooms promptly (+1s) before applying bounded
 *   exponential backoff (15s -> 300s cap; in-memory counter resets to 15s on
 *   DO restart) to failing rooms.
 * - Returns `nextAlarmAtMs: null` once all events are sealed (zero idle cost).
 */
export class CoordinatorLifecycleDriver {
  private readonly deps: CoordinatorLifecycleDeps;
  private readonly sweepFailures = new Map<string, number>();

  constructor(deps: CoordinatorLifecycleDeps) {
    this.deps = deps;
  }

  getPendingLifecycleTargetMs(eventId: string, nowMs: number): number | null {
    this.deps.ensureSchemaSync();
    const row = this.deps.storage.exec<{
      ends_at_ms: number;
      persisted_close_at_ms: number | null;
      seal_mode: string | null;
    }>(
      `SELECT ends_at_ms, persisted_close_at_ms, seal_mode
       FROM coordinator_events
       WHERE event_id = ? AND manifest_checksum_sha256 IS NULL`,
      eventId
    ).rows[0];
    if (!row) return null;
    const endsAtMs = Number(row.ends_at_ms);
    if (!Number.isFinite(endsAtMs)) return null;
    const controlState = this.deps.getControlState(eventId);
    const isClosing =
      row.persisted_close_at_ms !== null ||
      row.seal_mode === 'cancelled' ||
      Boolean(controlState?.cancelledEvents[eventId]);
    if (isClosing || nowMs >= endsAtMs) {
      return nowMs + LIFECYCLE_BATCH_CONTINUE_DELAY_MS;
    }
    return Math.min(
      nowMs + LIFECYCLE_REFRESH_INTERVAL_MS,
      endsAtMs + LIFECYCLE_POST_CLOSE_GRACE_MS
    );
  }

  isActiveUnsealedEvent(eventId: string, nowMs: number): boolean {
    this.deps.ensureSchemaSync();
    const row = this.deps.storage.exec<{
      ends_at_ms: number;
      persisted_close_at_ms: number | null;
      seal_mode: string | null;
    }>(
      `SELECT ends_at_ms, persisted_close_at_ms, seal_mode
       FROM coordinator_events
       WHERE event_id = ? AND manifest_checksum_sha256 IS NULL`,
      eventId
    ).rows[0];
    if (!row) return false;
    const endsAtMs = Number(row.ends_at_ms);
    if (!Number.isFinite(endsAtMs)) return false;
    if (
      row.persisted_close_at_ms !== null ||
      row.seal_mode === 'cancelled' ||
      nowMs >= endsAtMs
    ) {
      return false;
    }
    const controlState = this.deps.getControlState(eventId);
    return !controlState?.cancelledEvents[eventId];
  }

  async tickLifecycle(
    nowMs: number,
    options?: { maxRoomsPerSweep?: number; clock?: () => number }
  ): Promise<{ nextAlarmAtMs: number | null }> {
    this.deps.ensureSchemaSync();
    const pending = this.deps.storage.exec<{
      event_id: string;
      ends_at_ms: number;
      persisted_close_at_ms: number | null;
      seal_mode: string | null;
    }>(
      `SELECT event_id, ends_at_ms, persisted_close_at_ms, seal_mode
       FROM coordinator_events
       WHERE manifest_checksum_sha256 IS NULL`
    ).rows;

    let nextAlarmAtMs: number | null = null;
    const schedule = (atMs: number) => {
      if (!Number.isFinite(atMs)) return;
      nextAlarmAtMs =
        nextAlarmAtMs === null ? atMs : Math.min(nextAlarmAtMs, atMs);
    };
    const getCompletionTimeMs = (): number =>
      options?.clock ? Math.max(nowMs, options.clock()) : nowMs;
    const scheduleFailureBackoff = (eventId: string): number => {
      const failures = (this.sweepFailures.get(eventId) ?? 0) + 1;
      this.sweepFailures.set(eventId, failures);
      const delayMs = Math.min(
        LIFECYCLE_RETRY_BASE_MS * 2 ** (failures - 1),
        LIFECYCLE_RETRY_MAX_MS
      );
      schedule(getCompletionTimeMs() + delayMs);
      return delayMs;
    };

    const batchLimit =
      options?.maxRoomsPerSweep ?? LIFECYCLE_MAX_ROOMS_PER_SWEEP;

    for (const row of pending) {
      const endsAtMs = Number(row.ends_at_ms);
      if (!Number.isFinite(endsAtMs)) continue;

      try {
        const currentControlState = this.deps.getControlState(row.event_id);
        const isCancelledInControlState = Boolean(
          currentControlState?.cancelledEvents[row.event_id]
        );
        const isClosing =
          row.persisted_close_at_ms !== null ||
          row.seal_mode === 'cancelled' ||
          isCancelledInControlState;

        if (!isClosing && nowMs < endsAtMs) {
          this.deps.refreshControlStateFreshness(row.event_id, nowMs);
          schedule(
            Math.min(
              nowMs + LIFECYCLE_REFRESH_INTERVAL_MS,
              endsAtMs + LIFECYCLE_POST_CLOSE_GRACE_MS
            )
          );
          continue;
        }

        const sealMode: QuizRoomSealMode =
          (row.seal_mode as QuizRoomSealMode | null) ??
          (isCancelledInControlState ? 'cancelled' : 'scheduled_ends_at');
        const result = await this.deps.sweepClose({
          eventId: row.event_id,
          nowMs,
          mode: sealMode,
          maxRoomsPerSweep: batchLimit,
        });
        const hasUntouchedPending = result.pendingRoomIds.some(
          (roomId) => !(roomId in result.failedRooms)
        );
        if (result.allRoomsSealed) {
          this.sweepFailures.delete(row.event_id);
        } else if (result.archiveInProgress) {
          this.sweepFailures.delete(row.event_id);
          schedule(getCompletionTimeMs());
        } else if (hasUntouchedPending) {
          this.sweepFailures.delete(row.event_id);
          schedule(getCompletionTimeMs() + LIFECYCLE_BATCH_CONTINUE_DELAY_MS);
        } else {
          scheduleFailureBackoff(row.event_id);
        }
      } catch (error) {
        const retryDelayMs = scheduleFailureBackoff(row.event_id);
        console.error('[EventCoordinator] tickLifecycle sweepClose failed', {
          eventId: row.event_id,
          retryDelayMs,
          error: error instanceof Error ? error.message : String(error),
        });
      }
    }

    return { nextAlarmAtMs };
  }
}
