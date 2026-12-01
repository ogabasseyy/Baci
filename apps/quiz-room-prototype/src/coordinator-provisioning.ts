import { type QuizControlStateSnapshot, QuizRoomError } from './contracts';
import { createEmptyControlState } from './control-state';
import type { RoomStorageBackend, SqlRow } from './sqlite-adapter';

interface FrozenEventRow extends SqlRow {
  event_id: string;
  ends_at_ms: number;
  expected_rooms_json: string;
}

export interface FreezeCompatibilityParams {
  eventId: string;
  endsAtMs: number;
  expectedRoomIds: readonly string[];
  configDigest?: string;
}

export interface BeginInitProvisioningParams extends FreezeCompatibilityParams {
  configDigest: string;
  attemptId: string;
  nowMs: number;
  leaseTtlMs?: number;
}

export interface CommitInitProvisioningParams
  extends FreezeCompatibilityParams {
  configDigest: string;
  attemptId: string;
  nowMs?: number;
}

export function assertValidEndsAtMs(
  endsAtMs: unknown
): asserts endsAtMs is number {
  if (
    typeof endsAtMs !== 'number' ||
    !Number.isSafeInteger(endsAtMs) ||
    endsAtMs <= 0
  ) {
    throw new QuizRoomError(
      'QUIZ_INVALID_INPUT',
      'endsAtMs must be a positive safe integer timestamp',
      400
    );
  }
}

export class CoordinatorProvisioningStore {
  private readonly storage: RoomStorageBackend;
  private readonly ensureSchemaSync: () => void;
  private readonly getControlState: (
    eventId: string
  ) => QuizControlStateSnapshot | null;

  constructor(opts: {
    storage: RoomStorageBackend;
    ensureSchemaSync: () => void;
    getControlState: (eventId: string) => QuizControlStateSnapshot | null;
  }) {
    this.storage = opts.storage;
    this.ensureSchemaSync = opts.ensureSchemaSync;
    this.getControlState = opts.getControlState;
  }

  private refreshControlStateInsideTxSync(
    eventId: string,
    nowMs: number
  ): void {
    const cur = this.getControlState(eventId);
    const next: QuizControlStateSnapshot = cur
      ? { ...cur, updatedAtMs: Math.max(cur.updatedAtMs, nowMs) }
      : createEmptyControlState(nowMs, 1);
    this.storage.exec(
      `INSERT INTO coordinator_control_state (event_id, snapshot_json) VALUES (?, ?)
       ON CONFLICT(event_id) DO UPDATE SET snapshot_json = excluded.snapshot_json`,
      eventId,
      JSON.stringify(next)
    );
  }

  assertFreezeCompatible(params: FreezeCompatibilityParams): {
    frozen: boolean;
  } {
    this.ensureSchemaSync();
    const uniqueRooms = Array.from(new Set(params.expectedRoomIds)).sort();
    const existing = this.storage.exec<FrozenEventRow>(
      `SELECT event_id, ends_at_ms, expected_rooms_json FROM coordinator_events WHERE event_id = ?`,
      params.eventId
    ).rows[0];
    if (!existing) {
      return { frozen: false };
    }
    const expectedRoomsJson = JSON.stringify(uniqueRooms);
    const existingDigest = this.storage.exec<{ config_digest: string }>(
      `SELECT config_digest FROM coordinator_event_digests WHERE event_id = ?`,
      params.eventId
    ).rows[0]?.config_digest;
    const digestMatches =
      params.configDigest === undefined ||
      (existingDigest !== undefined && existingDigest === params.configDigest);
    if (
      existing.ends_at_ms === params.endsAtMs &&
      existing.expected_rooms_json === expectedRoomsJson &&
      digestMatches
    ) {
      return { frozen: true };
    }
    throw new QuizRoomError(
      'QUIZ_COORDINATOR_ALREADY_FROZEN',
      `Coordinator for ${params.eventId} is already frozen with a different configuration`,
      409
    );
  }

  private readLeaseInsideTxSync(
    eventId: string
  ): { attempt_id: string; expires_at_ms: number } | undefined {
    return this.storage.exec<{ attempt_id: string; expires_at_ms: number }>(
      `SELECT attempt_id, expires_at_ms FROM coordinator_init_leases WHERE event_id = ?`,
      eventId
    ).rows[0];
  }

  beginInitProvisioning(
    params: BeginInitProvisioningParams
  ):
    | { status: 'reserved'; provisioningEpoch: number }
    | { status: 'already_frozen' } {
    assertValidEndsAtMs(params.endsAtMs);
    const leaseTtlMs = params.leaseTtlMs ?? 30_000;
    this.ensureSchemaSync();
    return this.storage.transactionSync(() => {
      if (this.assertFreezeCompatible(params).frozen) {
        this.refreshControlStateInsideTxSync(params.eventId, params.nowMs);
        return { status: 'already_frozen' as const };
      }
      const activeLease = this.readLeaseInsideTxSync(params.eventId);
      if (
        activeLease &&
        activeLease.expires_at_ms > params.nowMs &&
        activeLease.attempt_id !== params.attemptId
      ) {
        throw new QuizRoomError(
          'QUIZ_PROVISIONING_IN_PROGRESS',
          `Provisioning is already in progress for ${params.eventId}`,
          409
        );
      }
      const prevEpochRow = this.storage.exec<{ epoch: number }>(
        `SELECT epoch FROM coordinator_init_epochs WHERE event_id = ?`,
        params.eventId
      ).rows[0];
      const nextEpoch = Number(prevEpochRow?.epoch ?? 0) + 1;
      this.storage.exec(
        `INSERT INTO coordinator_init_epochs (event_id, epoch) VALUES (?, ?)
         ON CONFLICT(event_id) DO UPDATE SET epoch = excluded.epoch`,
        params.eventId,
        nextEpoch
      );
      const uniqueRooms = Array.from(new Set(params.expectedRoomIds)).sort();
      this.storage.exec(
        `INSERT INTO coordinator_init_leases (
          event_id, attempt_id, ends_at_ms, expected_rooms_json, config_digest, expires_at_ms
        ) VALUES (?, ?, ?, ?, ?, ?)
        ON CONFLICT(event_id) DO UPDATE SET
          attempt_id = excluded.attempt_id, ends_at_ms = excluded.ends_at_ms,
          expected_rooms_json = excluded.expected_rooms_json,
          config_digest = excluded.config_digest, expires_at_ms = excluded.expires_at_ms`,
        params.eventId,
        params.attemptId,
        params.endsAtMs,
        JSON.stringify(uniqueRooms),
        params.configDigest,
        params.nowMs + leaseTtlMs
      );
      this.refreshControlStateInsideTxSync(params.eventId, params.nowMs);
      return { status: 'reserved' as const, provisioningEpoch: nextEpoch };
    });
  }

  assertNoActiveLeaseInsideTxSync(eventId: string, nowMs: number): void {
    const activeLease = this.readLeaseInsideTxSync(eventId);
    if (activeLease && activeLease.expires_at_ms > nowMs) {
      throw new QuizRoomError(
        'QUIZ_PROVISIONING_IN_PROGRESS',
        `Provisioning is already in progress for ${eventId}`,
        409
      );
    }
  }

  private assertOwnedActiveLeaseInsideTxSync(
    eventId: string,
    attemptId: string,
    nowMs: number,
    phase: string
  ): void {
    const lease = this.readLeaseInsideTxSync(eventId);
    if (
      !lease ||
      lease.attempt_id !== attemptId ||
      lease.expires_at_ms <= nowMs
    ) {
      throw new QuizRoomError(
        'QUIZ_PROVISIONING_LEASE_LOST',
        `Provisioning lease for ${eventId} was lost or expired ${phase}`,
        409
      );
    }
  }

  private deleteLeaseInsideTxSync(eventId: string, attemptId: string): void {
    this.storage.exec(
      `DELETE FROM coordinator_init_leases WHERE event_id = ? AND attempt_id = ?`,
      eventId,
      attemptId
    );
  }

  renewInitProvisioning(params: {
    eventId: string;
    attemptId: string;
    nowMs: number;
    leaseTtlMs?: number;
  }): void {
    this.ensureSchemaSync();
    this.storage.transactionSync(() => {
      this.assertOwnedActiveLeaseInsideTxSync(
        params.eventId,
        params.attemptId,
        params.nowMs,
        'during fan-out'
      );
      this.storage.exec(
        `UPDATE coordinator_init_leases SET expires_at_ms = ? WHERE event_id = ? AND attempt_id = ?`,
        params.nowMs + (params.leaseTtlMs ?? 30_000),
        params.eventId,
        params.attemptId
      );
    });
  }

  commitInitProvisioning(params: CommitInitProvisioningParams): void {
    assertValidEndsAtMs(params.endsAtMs);
    const nowMs = params.nowMs ?? Date.now();
    this.ensureSchemaSync();
    this.storage.transactionSync(() => {
      if (this.assertFreezeCompatible(params).frozen) {
        this.deleteLeaseInsideTxSync(params.eventId, params.attemptId);
        this.refreshControlStateInsideTxSync(params.eventId, nowMs);
        return;
      }
      this.assertOwnedActiveLeaseInsideTxSync(
        params.eventId,
        params.attemptId,
        nowMs,
        'before commit'
      );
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
      this.storage.exec(
        `INSERT INTO coordinator_event_digests (event_id, config_digest) VALUES (?, ?)
         ON CONFLICT(event_id) DO UPDATE SET config_digest = excluded.config_digest`,
        params.eventId,
        params.configDigest
      );
      for (const roomId of uniqueRooms) {
        this.storage.exec(
          `INSERT INTO coordinator_room_seals (event_id, room_id, status, attempts)
           VALUES (?, ?, 'pending', 0) ON CONFLICT(event_id, room_id) DO NOTHING`,
          params.eventId,
          roomId
        );
      }
      this.deleteLeaseInsideTxSync(params.eventId, params.attemptId);
      this.refreshControlStateInsideTxSync(params.eventId, nowMs);
    });
  }

  releaseInitProvisioning(params: {
    eventId: string;
    attemptId: string;
  }): void {
    this.ensureSchemaSync();
    this.storage.transactionSync(() => {
      this.deleteLeaseInsideTxSync(params.eventId, params.attemptId);
    });
  }
}
