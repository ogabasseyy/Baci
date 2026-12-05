import type { QuizControlStateSnapshot, QuizRoomSealMode } from './contracts';
import type { CoordinatorStateSnapshot } from './coordinator';
import type { RoomStorageBackend } from './sqlite-adapter';

const LIFECYCLE_REFRESH_INTERVAL_MS = 30_000;
const LIFECYCLE_POST_CLOSE_GRACE_MS = 2_000;
export const LIFECYCLE_BATCH_CONTINUE_DELAY_MS = 1_000;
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
 *   durable exponential backoff (15s to 300s) to failing rooms.
 * - Returns `nextAlarmAtMs: null` once all events are sealed (zero idle cost).
 */
export class CoordinatorLifecycleDriver {
  private readonly deps: CoordinatorLifecycleDeps;

  constructor(deps: CoordinatorLifecycleDeps) {
    this.deps = deps;
  }

  getArchiveAlarmEvent(eventId: string | null) {
    this.deps.ensureSchemaSync();
    const row = this.deps.storage.exec<{
      event_id: string;
      ends_at_ms: number;
      manifest_checksum_sha256: string | null;
      seal_mode: string | null;
    }>(
      eventId
        ? `SELECT event_id, ends_at_ms, manifest_checksum_sha256, seal_mode
           FROM coordinator_events WHERE event_id = ? AND persisted_close_at_ms IS NOT NULL`
        : `SELECT event_id, ends_at_ms, manifest_checksum_sha256, seal_mode
           FROM coordinator_events WHERE persisted_close_at_ms IS NOT NULL
             AND manifest_checksum_sha256 IS NULL AND seal_mode IS NOT 'cancelled'
           ORDER BY ends_at_ms, event_id LIMIT 1`,
      ...(eventId ? [eventId] : [])
    ).rows[0];
    return row
      ? {
          eventId: row.event_id,
          endsAtMs: row.ends_at_ms,
          allRoomsSealed: row.manifest_checksum_sha256 !== null,
          sealMode: row.seal_mode,
        }
      : null;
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
    const clearRetry = (eventId: string) => {
      this.deps.storage.exec(
        'DELETE FROM coordinator_seal_retry WHERE event_id = ?',
        eventId
      );
    };
    const scheduleFailureBackoff = (
      eventId: string,
      previousFailures: number
    ) => {
      const failures = Math.min(previousFailures + 1, 10);
      const delayMs = Math.min(
        LIFECYCLE_RETRY_BASE_MS * 2 ** (failures - 1),
        LIFECYCLE_RETRY_MAX_MS
      );
      const retryAtMs = getCompletionTimeMs() + delayMs;
      const retry = this.deps.storage.exec(
        `INSERT INTO coordinator_seal_retry(event_id, failures, retry_at_ms)
         SELECT event_id, ?, ? FROM coordinator_events
         WHERE event_id = ? AND manifest_checksum_sha256 IS NULL
         ON CONFLICT(event_id) DO UPDATE SET failures = excluded.failures, retry_at_ms = excluded.retry_at_ms`,
        failures,
        retryAtMs,
        eventId
      );
      if (retry.rowsWritten > 0) schedule(retryAtMs);
      return delayMs;
    };

    const batchLimit =
      options?.maxRoomsPerSweep ?? LIFECYCLE_MAX_ROOMS_PER_SWEEP;

    for (const row of pending) {
      const endsAtMs = Number(row.ends_at_ms);
      if (!Number.isFinite(endsAtMs)) continue;

      const retry = this.deps.storage.exec<{
        failures: number;
        retry_at_ms: number;
      }>(
        'SELECT failures, retry_at_ms FROM coordinator_seal_retry WHERE event_id = ?',
        row.event_id
      ).rows[0];
      if (retry && nowMs < retry.retry_at_ms) {
        schedule(retry.retry_at_ms);
        continue;
      }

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
        if (result.allRoomsSealed) continue;
        const hasUntouchedPending = result.pendingRoomIds.some(
          (roomId) => !(roomId in result.failedRooms)
        );
        if (hasUntouchedPending) {
          if (retry) clearRetry(row.event_id);
          schedule(getCompletionTimeMs() + LIFECYCLE_BATCH_CONTINUE_DELAY_MS);
        } else {
          scheduleFailureBackoff(row.event_id, retry?.failures ?? 0);
        }
      } catch (error) {
        const retryDelayMs = scheduleFailureBackoff(
          row.event_id,
          retry?.failures ?? 0
        );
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
