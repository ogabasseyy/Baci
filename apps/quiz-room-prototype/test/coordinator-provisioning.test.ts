import { describe, expect, it } from 'vitest';
import { QuizRoomError } from '../src/contracts';
import { EventCoordinatorEngine } from '../src/coordinator';
import { NodeSqliteAdapter } from '../src/node-sqlite-adapter';

function createEngine(storage = new NodeSqliteAdapter(':memory:')) {
  return {
    storage,
    engine: new EventCoordinatorEngine({
      storage,
      roomClient: {
        sealRoom: async () => {
          throw new Error('unexpected seal call');
        },
      },
    }),
  };
}

function expectQuizError(fn: () => void, status: number, code: string) {
  try {
    fn();
    throw new Error(`Expected QuizRoomError(${status}, ${code})`);
  } catch (error) {
    if (!(error instanceof QuizRoomError)) throw error;
    expect(error.status).toBe(status);
    expect(error.code).toBe(code);
  }
}

describe('CoordinatorProvisioningStore', () => {
  it('initializes schema outside transaction rollback when upgrading a legacy frozen coordinator DB', () => {
    const storage = new NodeSqliteAdapter(':memory:');
    // Simulate a pre-upgrade DO that only has the legacy coordinator_events table
    storage.exec(`
      CREATE TABLE coordinator_events (
        event_id TEXT PRIMARY KEY,
        ends_at_ms INTEGER NOT NULL,
        persisted_close_at_ms INTEGER,
        seal_mode TEXT,
        expected_rooms_json TEXT NOT NULL,
        manifest_checksum_sha256 TEXT
      ) WITHOUT ROWID;
    `);
    const endsAtMs = 1_700_000_060_000;
    storage.exec(
      `INSERT INTO coordinator_events (
        event_id, ends_at_ms, persisted_close_at_ms, seal_mode,
        expected_rooms_json, manifest_checksum_sha256
      ) VALUES (?, ?, NULL, NULL, ?, NULL)`,
      'evt-legacy',
      endsAtMs,
      JSON.stringify(['evt-legacy:room-0000'])
    );

    const { engine } = createEngine(storage);
    const params = {
      eventId: 'evt-legacy',
      endsAtMs,
      expectedRoomIds: ['evt-legacy:room-0000'],
      configDigest: 'a'.repeat(64),
      attemptId: 'att-1',
      nowMs: 1_700_000_000_000,
    };

    // First call creates new tables outside the rollback scope, then throws 409
    expectQuizError(
      () => engine.beginInitProvisioning(params),
      409,
      'QUIZ_COORDINATOR_ALREADY_FROZEN'
    );
    // Second call on the same engine must ALSO return 409 (not SQLite "no such table")
    expectQuizError(
      () => engine.beginInitProvisioning({ ...params, attemptId: 'att-2' }),
      409,
      'QUIZ_COORDINATOR_ALREADY_FROZEN'
    );
  });

  it('reserves, enforces single-flight conflict, renews, and handles lease expiry with monotonic epochs', () => {
    const { engine } = createEngine();
    const baseMs = 1_700_000_000_000;
    const endsAtMs = baseMs + 60_000;

    const r1 = engine.beginInitProvisioning({
      eventId: 'evt-lease',
      endsAtMs,
      expectedRoomIds: ['evt-lease:room-0000'],
      configDigest: '1'.repeat(64),
      attemptId: 'att-1',
      nowMs: baseMs,
      leaseTtlMs: 30_000,
    });
    expect(r1).toEqual({ status: 'reserved', provisioningEpoch: 1 });
    expect(engine.getControlState('evt-lease')?.updatedAtMs).toBe(baseMs);

    // Overlapping attempt within TTL fails with 409 QUIZ_PROVISIONING_IN_PROGRESS
    expectQuizError(
      () =>
        engine.beginInitProvisioning({
          eventId: 'evt-lease',
          endsAtMs,
          expectedRoomIds: ['evt-lease:room-0000'],
          configDigest: '2'.repeat(64),
          attemptId: 'att-2',
          nowMs: baseMs + 10_000,
          leaseTtlMs: 30_000,
        }),
      409,
      'QUIZ_PROVISIONING_IN_PROGRESS'
    );

    // Renewal by wrong attempt fails 409; renewal by owner extends TTL past baseMs + 30_000
    expectQuizError(
      () =>
        engine.renewInitProvisioning({
          eventId: 'evt-lease',
          attemptId: 'att-wrong',
          nowMs: baseMs + 20_000,
          leaseTtlMs: 30_000,
        }),
      409,
      'QUIZ_PROVISIONING_LEASE_LOST'
    );
    engine.renewInitProvisioning({
      eventId: 'evt-lease',
      attemptId: 'att-1',
      nowMs: baseMs + 20_000,
      leaseTtlMs: 30_000,
    });

    // At baseMs + 40_000, att-1's renewed lease (expires at +50_000) still blocks att-2
    expectQuizError(
      () =>
        engine.beginInitProvisioning({
          eventId: 'evt-lease',
          endsAtMs,
          expectedRoomIds: ['evt-lease:room-0000'],
          configDigest: '2'.repeat(64),
          attemptId: 'att-2',
          nowMs: baseMs + 40_000,
          leaseTtlMs: 30_000,
        }),
      409,
      'QUIZ_PROVISIONING_IN_PROGRESS'
    );

    // At baseMs + 51_000, lease expired -> renewal and commit by att-1 fail even with no successor
    expectQuizError(
      () =>
        engine.renewInitProvisioning({
          eventId: 'evt-lease',
          attemptId: 'att-1',
          nowMs: baseMs + 51_000,
          leaseTtlMs: 30_000,
        }),
      409,
      'QUIZ_PROVISIONING_LEASE_LOST'
    );
    expectQuizError(
      () =>
        engine.commitInitProvisioning({
          eventId: 'evt-lease',
          endsAtMs,
          expectedRoomIds: ['evt-lease:room-0000'],
          configDigest: '1'.repeat(64),
          attemptId: 'att-1',
          nowMs: baseMs + 51_000,
        }),
      409,
      'QUIZ_PROVISIONING_LEASE_LOST'
    );

    // At baseMs + 51_000, lease expired -> att-2 takes over with epoch 2
    const r2 = engine.beginInitProvisioning({
      eventId: 'evt-lease',
      endsAtMs,
      expectedRoomIds: ['evt-lease:room-0000'],
      configDigest: '2'.repeat(64),
      attemptId: 'att-2',
      nowMs: baseMs + 51_000,
      leaseTtlMs: 30_000,
    });
    expect(r2).toEqual({ status: 'reserved', provisioningEpoch: 2 });

    // Standalone freezeExpectedRooms is blocked while att-2's lease is active
    expectQuizError(
      () =>
        engine.freezeExpectedRooms({
          eventId: 'evt-lease',
          endsAtMs,
          expectedRoomIds: ['evt-lease:room-0000'],
          nowMs: baseMs + 52_000,
        }),
      409,
      'QUIZ_PROVISIONING_IN_PROGRESS'
    );

    // Stale att-1 cannot commit after losing lease
    expectQuizError(
      () =>
        engine.commitInitProvisioning({
          eventId: 'evt-lease',
          endsAtMs,
          expectedRoomIds: ['evt-lease:room-0000'],
          configDigest: '1'.repeat(64),
          attemptId: 'att-1',
        }),
      409,
      'QUIZ_PROVISIONING_LEASE_LOST'
    );
  });

  it('releases lease only for matching attemptId and supports commit + idempotent frozen replay', () => {
    const { engine } = createEngine();
    const baseMs = 1_700_000_000_000;
    const endsAtMs = baseMs + 60_000;
    const digest = 'f'.repeat(64);

    engine.beginInitProvisioning({
      eventId: 'evt-commit',
      endsAtMs,
      expectedRoomIds: ['evt-commit:room-0000'],
      configDigest: digest,
      attemptId: 'att-1',
      nowMs: baseMs,
    });

    // Release with wrong attemptId does not clear att-1's lease
    engine.releaseInitProvisioning({
      eventId: 'evt-commit',
      attemptId: 'att-other',
    });
    expectQuizError(
      () =>
        engine.beginInitProvisioning({
          eventId: 'evt-commit',
          endsAtMs,
          expectedRoomIds: ['evt-commit:room-0000'],
          configDigest: digest,
          attemptId: 'att-2',
          nowMs: baseMs + 1_000,
        }),
      409,
      'QUIZ_PROVISIONING_IN_PROGRESS'
    );

    // Release by owner frees the event for a retry
    engine.releaseInitProvisioning({
      eventId: 'evt-commit',
      attemptId: 'att-1',
    });
    const retry = engine.beginInitProvisioning({
      eventId: 'evt-commit',
      endsAtMs,
      expectedRoomIds: ['evt-commit:room-0000'],
      configDigest: digest,
      attemptId: 'att-2',
      nowMs: baseMs + 2_000,
    });
    expect(retry).toEqual({ status: 'reserved', provisioningEpoch: 2 });

    // Commit freezes the event + digest
    engine.commitInitProvisioning({
      eventId: 'evt-commit',
      endsAtMs,
      expectedRoomIds: ['evt-commit:room-0000'],
      configDigest: digest,
      attemptId: 'att-2',
      nowMs: baseMs + 3_000,
    });

    // Idempotent replay after 120s returns already_frozen and refreshes control state
    const replay = engine.beginInitProvisioning({
      eventId: 'evt-commit',
      endsAtMs,
      expectedRoomIds: ['evt-commit:room-0000'],
      configDigest: digest,
      attemptId: 'att-3',
      nowMs: baseMs + 120_000,
    });
    expect(replay).toEqual({ status: 'already_frozen' });
    expect(engine.getControlState('evt-commit')?.updatedAtMs).toBe(
      baseMs + 120_000
    );

    // Conflicting digest fails with 409 QUIZ_COORDINATOR_ALREADY_FROZEN
    expectQuizError(
      () =>
        engine.beginInitProvisioning({
          eventId: 'evt-commit',
          endsAtMs,
          expectedRoomIds: ['evt-commit:room-0000'],
          configDigest: 'e'.repeat(64),
          attemptId: 'att-4',
          nowMs: baseMs + 121_000,
        }),
      409,
      'QUIZ_COORDINATOR_ALREADY_FROZEN'
    );
  });
});
