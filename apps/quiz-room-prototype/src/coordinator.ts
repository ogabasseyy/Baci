import {
  type BillingCounters,
  createEmptyBillingCounters,
  type QuizControlStateSnapshot,
  QuizRoomError,
  type QuizRoomSealManifest,
  type QuizRoomSealMode,
} from './contracts';
import { createEmptyControlState } from './control-state';
import {
  assertValidEndsAtMs,
  type BeginInitProvisioningParams,
  type CommitInitProvisioningParams,
  CoordinatorProvisioningStore,
  type FreezeCompatibilityParams,
} from './coordinator-provisioning';
import { sha256Hex } from './crypto';
import type { RoomStorageBackend, SqlRow } from './sqlite-adapter';

export interface CoordinatorRoomClient {
  sealRoom(params: {
    eventId: string;
    roomId: string;
    persistedCloseAtMs: number;
    mode: QuizRoomSealMode;
    endsAtMs: number;
  }): Promise<QuizRoomSealManifest>;
}

export interface CoordinatorStateSnapshot {
  eventId: string;
  endsAtMs: number;
  persistedCloseAtMs: number | null;
  sealMode: QuizRoomSealMode | null;
  expectedRoomIds: readonly string[];
  sealedCount: number;
  allRoomsSealed: boolean;
  totalAttempts: number;
  totalAnswers: number;
  totalBatches: number;
  manifestChecksumSha256: string | null;
  pendingRoomIds: readonly string[];
  failedRooms: Readonly<Record<string, string>>;
}

interface CoordMetaRow extends SqlRow {
  event_id: string;
  ends_at_ms: number;
  persisted_close_at_ms: number | null;
  seal_mode: string | null;
  expected_rooms_json: string;
  manifest_checksum_sha256: string | null;
}

interface CoordRoomSealRow extends SqlRow {
  event_id: string;
  room_id: string;
  status: string;
  manifest_json: string | null;
  last_error: string | null;
  attempts: number;
}

const LIFECYCLE_REFRESH_INTERVAL_MS = 30_000;
const LIFECYCLE_POST_CLOSE_GRACE_MS = 2_000;
const LIFECYCLE_BATCH_CONTINUE_DELAY_MS = 1_000;
const LIFECYCLE_RETRY_BASE_MS = 15_000;
const LIFECYCLE_RETRY_MAX_MS = 300_000;
const LIFECYCLE_MAX_ROOMS_PER_SWEEP = 32;

/**
 * Retryable, SQLite-backed post-close coordinator sweeping EVERY expected room
 * (including never-opened rooms) with one persisted close timestamp and enforcing
 * the two-fact publication gate (`allRoomsSealed && scoringRunCompleted`).
 */
export class EventCoordinatorEngine {
  private readonly storage: RoomStorageBackend;
  private readonly roomClient: CoordinatorRoomClient;
  private readonly provisioning: CoordinatorProvisioningStore;
  private readonly lifecycleSweepFailures = new Map<string, number>();
  private schemaInitialized = false;

  constructor(options: {
    storage: RoomStorageBackend;
    roomClient: CoordinatorRoomClient;
  }) {
    this.storage = options.storage;
    this.roomClient = options.roomClient;
    this.provisioning = new CoordinatorProvisioningStore({
      storage: options.storage,
      ensureSchemaSync: () => this.ensureSchemaSync(),
      getControlState: (eventId) => this.getControlState(eventId),
    });
  }

  private ensureSchemaSync(): void {
    if (this.schemaInitialized) return;
    this.storage.exec(`
      CREATE TABLE IF NOT EXISTS coordinator_events (
        event_id TEXT PRIMARY KEY,
        ends_at_ms INTEGER NOT NULL,
        persisted_close_at_ms INTEGER,
        seal_mode TEXT,
        expected_rooms_json TEXT NOT NULL,
        manifest_checksum_sha256 TEXT
      ) WITHOUT ROWID;

      CREATE TABLE IF NOT EXISTS coordinator_room_seals (
        event_id TEXT NOT NULL,
        room_id TEXT NOT NULL,
        status TEXT NOT NULL,
        manifest_json TEXT,
        last_error TEXT,
        attempts INTEGER NOT NULL DEFAULT 0,
        PRIMARY KEY (event_id, room_id)
      ) WITHOUT ROWID;

      CREATE TABLE IF NOT EXISTS coordinator_control_state (
        event_id TEXT PRIMARY KEY,
        snapshot_json TEXT NOT NULL
      ) WITHOUT ROWID;

      CREATE TABLE IF NOT EXISTS coordinator_event_digests (
        event_id TEXT PRIMARY KEY,
        config_digest TEXT NOT NULL
      ) WITHOUT ROWID;

      CREATE TABLE IF NOT EXISTS coordinator_init_leases (
        event_id TEXT PRIMARY KEY,
        attempt_id TEXT NOT NULL,
        ends_at_ms INTEGER NOT NULL,
        expected_rooms_json TEXT NOT NULL,
        config_digest TEXT NOT NULL,
        expires_at_ms INTEGER NOT NULL
      ) WITHOUT ROWID;

      CREATE TABLE IF NOT EXISTS coordinator_init_epochs (
        event_id TEXT PRIMARY KEY,
        epoch INTEGER NOT NULL
      ) WITHOUT ROWID;
    `);
    this.schemaInitialized = true;
  }

  getControlState(eventId: string): QuizControlStateSnapshot | null {
    this.ensureSchemaSync();
    const row = this.storage.exec<{ snapshot_json: string }>(
      `SELECT snapshot_json FROM coordinator_control_state WHERE event_id = ?`,
      eventId
    ).rows[0];
    return row
      ? (JSON.parse(row.snapshot_json) as QuizControlStateSnapshot)
      : null;
  }

  setControlState(
    eventId: string,
    next: QuizControlStateSnapshot
  ): { applied: boolean; snapshot: QuizControlStateSnapshot } {
    return this.storage.transactionSync(() => {
      const current = this.getControlState(eventId);
      if (current) {
        if (next.version < current.version) {
          return { applied: false, snapshot: current };
        }
        if (
          next.version === current.version &&
          next.updatedAtMs <= current.updatedAtMs
        ) {
          return { applied: false, snapshot: current };
        }
      }
      this.storage.exec(
        `INSERT INTO coordinator_control_state (event_id, snapshot_json)
         VALUES (?, ?)
         ON CONFLICT(event_id) DO UPDATE SET snapshot_json = excluded.snapshot_json`,
        eventId,
        JSON.stringify(next)
      );
      return { applied: true, snapshot: next };
    });
  }

  refreshControlStateFreshness(
    eventId: string,
    updatedAtMs: number
  ): QuizControlStateSnapshot {
    return this.storage.transactionSync(() => {
      const current = this.getControlState(eventId);
      const next: QuizControlStateSnapshot = current
        ? {
            ...current,
            updatedAtMs: Math.max(current.updatedAtMs, updatedAtMs),
          }
        : createEmptyControlState(updatedAtMs, 1);
      this.storage.exec(
        `INSERT INTO coordinator_control_state (event_id, snapshot_json)
         VALUES (?, ?)
         ON CONFLICT(event_id) DO UPDATE SET snapshot_json = excluded.snapshot_json`,
        eventId,
        JSON.stringify(next)
      );
      return next;
    });
  }

  /**
   * Returns the next lifecycle alarm timestamp for an unsealed event, or null
   * if the event is not frozen or is already fully sealed. Used to self-heal
   * alarms for already-frozen coordinators on retry or control-state reads.
   */
  getPendingLifecycleTargetMs(eventId: string, nowMs: number): number | null {
    this.ensureSchemaSync();
    const row = this.storage.exec<{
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
    const isClosing =
      row.persisted_close_at_ms !== null || row.seal_mode === 'cancelled';
    if (isClosing || nowMs >= endsAtMs) {
      return nowMs + LIFECYCLE_BATCH_CONTINUE_DELAY_MS;
    }
    return Math.min(
      nowMs + LIFECYCLE_REFRESH_INTERVAL_MS,
      endsAtMs + LIFECYCLE_POST_CLOSE_GRACE_MS
    );
  }

  /**
   * Returns true when `eventId` is frozen, unsealed, not closing/cancelled, and
   * still before `endsAtMs`. Used to synchronously refresh freshness when
   * self-healing a missing alarm on a migrated coordinator.
   */
  isActiveUnsealedEvent(eventId: string, nowMs: number): boolean {
    this.ensureSchemaSync();
    const row = this.storage.exec<{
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
    const controlState = this.getControlState(eventId);
    return !controlState?.cancelledEvents[eventId];
  }

  /**
   * Periodic Durable Object alarm driver:
   * - `EventCoordinatorDO` is the edge control-state authority (mutations are
   *   pushed via `/api/quiz/admin/control-state`; rooms pull from it and fail
   *   closed on unreachable/stale snapshots). While an uncancelled event is
   *   before `endsAtMs`, this refreshes `updatedAtMs` every 30s from freeze time
   *   so rooms stay within the <60s freshness bound across multi-minute/hour
   *   windows. (Tradeoff: far-future events wake every 30s from freeze until
   *   `endsAtMs`, then stop completely once sealed.)
   * - Runs bounded `sweepClose` batches (`maxRoomsPerSweep`) once
   *   `nowMs >= endsAtMs` or an early cancellation/close has started
   *   (`persisted_close_at_ms IS NOT NULL` or `seal_mode = 'cancelled'`).
   * - Logs sweep failures and backs off exponentially (15s -> 300s cap;
   *   in-memory counter resets to 15s on DO restart) once all untouched rooms
   *   have been attempted.
   * - Returns `nextAlarmAtMs: null` once all events are sealed (zero idle cost).
   */
  async tickLifecycle(
    nowMs: number,
    options?: { maxRoomsPerSweep?: number }
  ): Promise<{ nextAlarmAtMs: number | null }> {
    this.ensureSchemaSync();
    const pending = this.storage.exec<{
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
    const scheduleFailureBackoff = (eventId: string): number => {
      const failures = (this.lifecycleSweepFailures.get(eventId) ?? 0) + 1;
      this.lifecycleSweepFailures.set(eventId, failures);
      const delayMs = Math.min(
        LIFECYCLE_RETRY_BASE_MS * 2 ** (failures - 1),
        LIFECYCLE_RETRY_MAX_MS
      );
      schedule(nowMs + delayMs);
      return delayMs;
    };

    const batchLimit =
      options?.maxRoomsPerSweep ?? LIFECYCLE_MAX_ROOMS_PER_SWEEP;

    for (const row of pending) {
      const endsAtMs = Number(row.ends_at_ms);
      if (!Number.isFinite(endsAtMs)) continue;

      const isClosing =
        row.persisted_close_at_ms !== null || row.seal_mode === 'cancelled';

      if (!isClosing && nowMs < endsAtMs) {
        const currentControlState = this.getControlState(row.event_id);
        if (!currentControlState?.cancelledEvents[row.event_id]) {
          this.refreshControlStateFreshness(row.event_id, nowMs);
        }
        schedule(
          Math.min(
            nowMs + LIFECYCLE_REFRESH_INTERVAL_MS,
            endsAtMs + LIFECYCLE_POST_CLOSE_GRACE_MS
          )
        );
        continue;
      }

      const sealMode: QuizRoomSealMode =
        (row.seal_mode as QuizRoomSealMode | null) ?? 'scheduled_ends_at';
      try {
        const result = await this.sweepClose({
          eventId: row.event_id,
          nowMs,
          mode: sealMode,
          maxRoomsPerSweep: batchLimit,
        });
        const hasUntouchedPending = result.pendingRoomIds.some(
          (roomId) => !(roomId in result.failedRooms)
        );
        if (result.allRoomsSealed) {
          this.lifecycleSweepFailures.delete(row.event_id);
        } else if (hasUntouchedPending) {
          this.lifecycleSweepFailures.delete(row.event_id);
          schedule(nowMs + LIFECYCLE_BATCH_CONTINUE_DELAY_MS);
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

  getBillingCounters(): BillingCounters {
    const sql = this.storage.getBillingTotals();
    return {
      ...createEmptyBillingCounters(),
      rowsRead: sql.rowsRead,
      rowsWritten: sql.rowsWritten,
    };
  }

  assertFreezeCompatible(params: FreezeCompatibilityParams): {
    frozen: boolean;
  } {
    return this.provisioning.assertFreezeCompatible(params);
  }

  beginInitProvisioning(
    params: BeginInitProvisioningParams
  ):
    | { status: 'reserved'; provisioningEpoch: number }
    | { status: 'already_frozen' } {
    return this.provisioning.beginInitProvisioning(params);
  }

  renewInitProvisioning(params: {
    eventId: string;
    attemptId: string;
    nowMs: number;
    leaseTtlMs?: number;
  }): void {
    this.provisioning.renewInitProvisioning(params);
  }

  commitInitProvisioning(params: CommitInitProvisioningParams): void {
    this.provisioning.commitInitProvisioning(params);
  }

  releaseInitProvisioning(params: {
    eventId: string;
    attemptId: string;
  }): void {
    this.provisioning.releaseInitProvisioning(params);
  }

  freezeExpectedRooms(params: {
    eventId: string;
    endsAtMs: number;
    expectedRoomIds: readonly string[];
    nowMs?: number;
  }): void {
    assertValidEndsAtMs(params.endsAtMs);
    const nowMs = params.nowMs ?? Date.now();
    this.ensureSchemaSync();
    this.storage.transactionSync(() => {
      const check = this.assertFreezeCompatible(params);
      if (check.frozen) return;
      this.provisioning.assertNoActiveLeaseInsideTxSync(params.eventId, nowMs);
      const uniqueRooms = Array.from(new Set(params.expectedRoomIds)).sort();

      this.storage.exec(
        `INSERT INTO coordinator_events (
          event_id, ends_at_ms, persisted_close_at_ms, seal_mode,
          expected_rooms_json, manifest_checksum_sha256
        ) VALUES (?, ?, NULL, NULL, ?, NULL)`,
        params.eventId,
        params.endsAtMs,
        JSON.stringify(uniqueRooms)
      );

      for (const roomId of uniqueRooms) {
        this.storage.exec(
          `INSERT INTO coordinator_room_seals (
            event_id, room_id, status, manifest_json, last_error, attempts
          ) VALUES (?, ?, 'pending', NULL, NULL, 0)
          ON CONFLICT(event_id, room_id) DO NOTHING`,
          params.eventId,
          roomId
        );
      }
    });
    if (nowMs < params.endsAtMs) {
      const currentControlState = this.getControlState(params.eventId);
      if (!currentControlState?.cancelledEvents[params.eventId]) {
        this.refreshControlStateFreshness(params.eventId, nowMs);
      }
    }
  }

  /**
   * Sweeps every unsealed expected room using the persisted close timestamp
   * (captured once on first close/cancel). Safe to call repeatedly across restarts.
   */
  async sweepClose(params: {
    eventId: string;
    nowMs?: number;
    mode?: QuizRoomSealMode;
    maxRoomsPerSweep?: number;
  }): Promise<CoordinatorStateSnapshot> {
    const prep = this.storage.transactionSync(() => {
      this.ensureSchemaSync();
      const meta = this.storage.exec<CoordMetaRow>(
        `SELECT * FROM coordinator_events WHERE event_id = ?`,
        params.eventId
      ).rows[0];
      if (!meta) {
        throw new QuizRoomError(
          'QUIZ_EVENT_NOT_FROZEN',
          `Coordinator has no frozen rooms for event ${params.eventId}`,
          404
        );
      }

      const mode: QuizRoomSealMode =
        (params.mode ?? (meta.seal_mode as QuizRoomSealMode | null)) ||
        'persisted_close';
      const nowMs = params.nowMs ?? Date.now();
      if (
        meta.persisted_close_at_ms === null &&
        mode !== 'cancelled' &&
        nowMs < meta.ends_at_ms
      ) {
        throw new QuizRoomError(
          'QUIZ_EVENT_STILL_ACTIVE',
          `Cannot close active event ${params.eventId} before endsAtMs`,
          409
        );
      }
      const persistedCloseAtMs = meta.persisted_close_at_ms ?? nowMs;

      if (meta.persisted_close_at_ms === null || meta.seal_mode === null) {
        this.storage.exec(
          `UPDATE coordinator_events
           SET persisted_close_at_ms = ?, seal_mode = ?
           WHERE event_id = ?`,
          persistedCloseAtMs,
          mode,
          params.eventId
        );
      }

      const pendingRows = this.storage.exec<CoordRoomSealRow>(
        `SELECT * FROM coordinator_room_seals
         WHERE event_id = ? AND status <> 'sealed'
         ORDER BY attempts ASC, room_id ASC`,
        params.eventId
      ).rows;

      const limit = params.maxRoomsPerSweep ?? pendingRows.length;
      return {
        endsAtMs: meta.ends_at_ms,
        persistedCloseAtMs,
        sealMode: (meta.seal_mode as QuizRoomSealMode | null) ?? mode,
        pendingRoomIds: pendingRows.slice(0, limit).map((r) => r.room_id),
      };
    });

    for (const roomId of prep.pendingRoomIds) {
      try {
        const manifest = await this.roomClient.sealRoom({
          eventId: params.eventId,
          roomId,
          persistedCloseAtMs: prep.persistedCloseAtMs,
          mode: prep.sealMode,
          endsAtMs: prep.endsAtMs,
        });
        this.storage.transactionSync(() => {
          this.storage.exec(
            `UPDATE coordinator_room_seals
             SET status = 'sealed', manifest_json = ?, last_error = NULL, attempts = attempts + 1
             WHERE event_id = ? AND room_id = ?`,
            JSON.stringify(manifest),
            params.eventId,
            roomId
          );
        });
      } catch (error) {
        const message =
          error instanceof Error ? error.message : 'Unknown seal error';
        this.storage.transactionSync(() => {
          this.storage.exec(
            `UPDATE coordinator_room_seals
             SET status = 'retry', last_error = ?, attempts = attempts + 1
             WHERE event_id = ? AND room_id = ? AND status <> 'sealed'`,
            message,
            params.eventId,
            roomId
          );
        });
      }
    }

    return this.getSnapshot(params.eventId);
  }

  async getSnapshot(eventId: string): Promise<CoordinatorStateSnapshot> {
    this.ensureSchemaSync();
    const meta = this.storage.exec<CoordMetaRow>(
      `SELECT * FROM coordinator_events WHERE event_id = ?`,
      eventId
    ).rows[0];
    if (!meta) {
      throw new QuizRoomError(
        'QUIZ_EVENT_NOT_FROZEN',
        `Coordinator has no frozen rooms for event ${eventId}`,
        404
      );
    }

    const expectedRoomIds = JSON.parse(meta.expected_rooms_json) as string[];
    const rows = this.storage.exec<CoordRoomSealRow>(
      `SELECT * FROM coordinator_room_seals WHERE event_id = ? ORDER BY room_id ASC`,
      eventId
    ).rows;

    let sealedCount = 0;
    let totalAttempts = 0;
    let totalAnswers = 0;
    let totalBatches = 0;
    const pendingRoomIds: string[] = [];
    const failedRooms: Record<string, string> = {};
    const manifests: QuizRoomSealManifest[] = [];

    for (const row of rows) {
      if (row.status === 'sealed' && row.manifest_json) {
        sealedCount += 1;
        const m = JSON.parse(row.manifest_json) as QuizRoomSealManifest;
        manifests.push(m);
        totalAttempts += m.attemptCount;
        totalAnswers += m.answerCount;
        totalBatches += m.batchCount;
      } else {
        pendingRoomIds.push(row.room_id);
        if (row.last_error) {
          failedRooms[row.room_id] = row.last_error;
        }
      }
    }

    const allRoomsSealed =
      expectedRoomIds.length === rows.length &&
      sealedCount === expectedRoomIds.length;

    let manifestChecksumSha256 = meta.manifest_checksum_sha256;
    if (allRoomsSealed && !manifestChecksumSha256) {
      manifestChecksumSha256 = await sha256Hex(
        JSON.stringify({
          eventId,
          persistedCloseAtMs: meta.persisted_close_at_ms,
          sealMode: meta.seal_mode,
          roomChecksums: manifests.map((m) => ({
            roomId: m.roomId,
            roomChecksumSha256: m.roomChecksumSha256,
          })),
        })
      );
      this.storage.exec(
        `UPDATE coordinator_events SET manifest_checksum_sha256 = ? WHERE event_id = ?`,
        manifestChecksumSha256,
        eventId
      );
    }

    return {
      eventId,
      endsAtMs: meta.ends_at_ms,
      persistedCloseAtMs: meta.persisted_close_at_ms,
      sealMode: (meta.seal_mode as QuizRoomSealMode | null) ?? null,
      expectedRoomIds,
      sealedCount,
      allRoomsSealed,
      totalAttempts,
      totalAnswers,
      totalBatches,
      manifestChecksumSha256,
      pendingRoomIds,
      failedRooms,
    };
  }

  /**
   * Two-fact publication gate: publication and awards are strictly blocked until
   * BOTH all expected rooms have sealed AND the DB scoring run has completed for
   * that sealed manifest checksum.
   */
  async canPublishResults(params: {
    eventId: string;
    completedScoringManifestChecksum: string | null;
  }): Promise<{ allowed: boolean; reason?: string }> {
    const snap = await this.getSnapshot(params.eventId);
    if (!snap.allRoomsSealed || !snap.manifestChecksumSha256) {
      return {
        allowed: false,
        reason: `Unsealed rooms remaining: ${snap.pendingRoomIds.length}`,
      };
    }
    if (
      !params.completedScoringManifestChecksum ||
      params.completedScoringManifestChecksum !== snap.manifestChecksumSha256
    ) {
      return {
        allowed: false,
        reason: 'Scoring run not completed for sealed manifest',
      };
    }
    return { allowed: true };
  }
}
