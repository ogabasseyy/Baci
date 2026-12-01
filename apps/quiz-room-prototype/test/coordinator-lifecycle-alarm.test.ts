import { describe, expect, it, vi } from 'vitest';
import type {
  QuizAdmissionTicket,
  QuizEventConfig,
  QuizRoomSealManifest,
} from '../src/contracts';
import {
  createEmptyControlState,
  QuizControlStateStore,
} from '../src/control-state';
import { EventCoordinatorEngine } from '../src/coordinator';
import { quizAnswerKeyHash } from '../src/crypto';
import { NodeSqliteAdapter } from '../src/node-sqlite-adapter';
import { QuizRoomEngine } from '../src/room-do';

async function buildScheduledConfig(
  startsAtMs: number,
  endsAtMs: number
): Promise<QuizEventConfig> {
  const correctHash = await quizAnswerKeyHash('opt-a');
  const slotId = '00000000-0000-4000-8000-000000000001';
  return {
    eventId: 'evt-sched-1',
    merchantId: 'merch-1',
    mode: 'test',
    contractVersion: 2,
    rulesVersion: 'test-v1',
    questionCount: 1,
    timePerQuestionSeconds: 15,
    maxAttempts: 1,
    startsAtMs,
    endsAtMs,
    status: 'scheduled',
    slots: [
      {
        id: slotId,
        slotIndex: 1,
        active: true,
        variants: [
          {
            id: '10000000-0000-4000-8000-000000000011',
            slotId,
            prompt: 'Scheduled question?',
            options: [
              { id: 'opt-a', label: 'Yes' },
              { id: 'opt-b', label: 'No' },
            ],
            answerKeyHash: correctHash,
            active: true,
          },
        ],
      },
    ],
  };
}

describe('Scheduled room start and coordinator lifecycle alarm', () => {
  it('blocks scheduled rooms before startsAtMs and opens automatically at startsAtMs', async () => {
    const startsAtMs = 1_760_000_060_000;
    const endsAtMs = 1_760_000_360_000;
    const storage = new NodeSqliteAdapter(':memory:');
    const controlState = new QuizControlStateStore(
      createEmptyControlState(startsAtMs - 5_000, 1)
    );
    const room = new QuizRoomEngine({
      roomId: 'evt-sched-1:room-0000',
      storage,
      controlState,
    });
    room.initialize(await buildScheduledConfig(startsAtMs, endsAtMs));

    const ticket: QuizAdmissionTicket = {
      userId: 'user-1',
      customerId: 'cust-1',
      merchantId: 'merch-1',
      eventId: 'evt-sched-1',
      roomId: 'evt-sched-1:room-0000',
      deviceHash: 'a'.repeat(64),
      leaderboardUsername: 'PlayerOne',
      expiresAtMs: endsAtMs + 60_000,
      admissionId: 'adm-1',
      mode: 'test',
    };

    expect(() =>
      room.startAttempt({
        ticket,
        integrityTier: 'strong',
        acceptedRulesVersion: 'test-v1',
        termsAccepted: true,
        startRequestId: 'req-early',
        appVersion: '2.1.686',
        platform: 'ios',
        nowMs: startsAtMs - 1_000,
      })
    ).toThrowError(/quiz_event_not_open/);

    const started = room.startAttempt({
      ticket,
      integrityTier: 'strong',
      acceptedRulesVersion: 'test-v1',
      termsAccepted: true,
      startRequestId: 'req-on-time',
      appVersion: '2.1.686',
      platform: 'ios',
      nowMs: startsAtMs,
    });
    expect(started.status).toBe('in_progress');
    storage.close();
  });

  it('refreshes control-state freshness before endsAtMs and auto-seals at endsAtMs', async () => {
    const storage = new NodeSqliteAdapter(':memory:');
    const sealedRooms: string[] = [];
    const coord = new EventCoordinatorEngine({
      storage,
      roomClient: {
        sealRoom: vi.fn(
          async ({
            eventId,
            roomId,
            persistedCloseAtMs,
            mode,
          }): Promise<QuizRoomSealManifest> => {
            sealedRooms.push(roomId);
            return {
              eventId,
              roomId,
              persistedCloseAtMs,
              sealMode: mode,
              eventStatus: 'completed',
              attemptCount: 0,
              answerCount: 0,
              batchIds: [],
              batchCount: 0,
              roomChecksumSha256: 'b'.repeat(64),
            };
          }
        ),
      },
    });

    const t0 = 1_760_000_000_000;
    const endsAtMs = t0 + 90_000;
    coord.freezeExpectedRooms({
      eventId: 'evt-life-1',
      endsAtMs,
      expectedRoomIds: ['evt-life-1:room-0000', 'evt-life-1:room-0001'],
      nowMs: t0,
    });
    expect(coord.getControlState('evt-life-1')?.updatedAtMs).toBe(t0);
    expect(coord.isActiveUnsealedEvent('evt-life-1', t0 + 1_000)).toBe(true);
    expect(coord.isActiveUnsealedEvent('evt-life-1', endsAtMs)).toBe(false);

    // Mid-event tick refreshes control-state freshness and schedules next 30s tick
    const mid = await coord.tickLifecycle(t0 + 45_000);
    expect(coord.getControlState('evt-life-1')?.updatedAtMs).toBe(t0 + 45_000);
    expect(mid.nextAlarmAtMs).toBe(t0 + 75_000);
    expect(sealedRooms).toEqual([]);

    // Post-close tick auto-seals all rooms at scheduled_ends_at and stops scheduling alarms
    const after = await coord.tickLifecycle(endsAtMs + 2_000);
    expect(sealedRooms).toEqual([
      'evt-life-1:room-0000',
      'evt-life-1:room-0001',
    ]);
    expect((await coord.getSnapshot('evt-life-1')).sealMode).toBe(
      'scheduled_ends_at'
    );
    expect(after.nextAlarmAtMs).toBeNull();
    expect(
      coord.getPendingLifecycleTargetMs('evt-life-1', endsAtMs + 3_000)
    ).toBeNull();
    storage.close();
  });

  it('retries partial early cancellations before endsAtMs', async () => {
    const storage = new NodeSqliteAdapter(':memory:');
    let failSecondRoom = true;
    const sealCalls: Array<{ roomId: string; mode: string }> = [];
    const coord = new EventCoordinatorEngine({
      storage,
      roomClient: {
        sealRoom: vi.fn(
          async ({
            eventId,
            roomId,
            persistedCloseAtMs,
            mode,
          }): Promise<QuizRoomSealManifest> => {
            sealCalls.push({ roomId, mode });
            if (roomId.endsWith('room-0001') && failSecondRoom) {
              throw new Error('transient room failure');
            }
            return {
              eventId,
              roomId,
              persistedCloseAtMs,
              sealMode: mode,
              eventStatus: 'cancelled',
              attemptCount: 0,
              answerCount: 0,
              batchIds: [],
              batchCount: 0,
              roomChecksumSha256: 'c'.repeat(64),
            };
          }
        ),
      },
    });

    const t0 = 1_760_000_000_000;
    const endsAtMs = t0 + 3_600_000; // 1 hour in the future
    coord.freezeExpectedRooms({
      eventId: 'evt-cancel-1',
      endsAtMs,
      expectedRoomIds: ['evt-cancel-1:room-0000', 'evt-cancel-1:room-0001'],
      nowMs: t0,
    });

    // Operator initiates early cancellation; second room fails transiently
    const firstSweep = await coord.sweepClose({
      eventId: 'evt-cancel-1',
      nowMs: t0 + 10_000,
      mode: 'cancelled',
    });
    expect(firstSweep.allRoomsSealed).toBe(false);
    expect(firstSweep.failedRooms['evt-cancel-1:room-0001']).toContain(
      'transient room failure'
    );

    // Next lifecycle tick BEFORE endsAtMs must retry the cancellation sweep (not wait for endsAtMs)
    const retry1 = await coord.tickLifecycle(t0 + 25_000);
    expect(retry1.nextAlarmAtMs).toBe(t0 + 25_000 + 15_000);

    // Second consecutive failure backs off to 30s
    const retry2 = await coord.tickLifecycle(t0 + 40_000);
    expect(retry2.nextAlarmAtMs).toBe(t0 + 40_000 + 30_000);

    // Once room recovers, tick completes cancellation well before endsAtMs
    failSecondRoom = false;
    const retry3 = await coord.tickLifecycle(t0 + 70_000);
    expect(retry3.nextAlarmAtMs).toBeNull();
    expect((await coord.getSnapshot('evt-cancel-1')).allRoomsSealed).toBe(true);
    expect(sealCalls.every((c) => c.mode === 'cancelled')).toBe(true);
    storage.close();
  });

  it('bounds alarm sweeps per tick and coalesces alarms across multiple events', async () => {
    const storage = new NodeSqliteAdapter(':memory:');
    const sealedRooms: string[] = [];
    const coord = new EventCoordinatorEngine({
      storage,
      roomClient: {
        sealRoom: vi.fn(
          async ({
            eventId,
            roomId,
            persistedCloseAtMs,
            mode,
          }): Promise<QuizRoomSealManifest> => {
            sealedRooms.push(roomId);
            return {
              eventId,
              roomId,
              persistedCloseAtMs,
              sealMode: mode,
              eventStatus: 'completed',
              attemptCount: 0,
              answerCount: 0,
              batchIds: [],
              batchCount: 0,
              roomChecksumSha256: 'd'.repeat(64),
            };
          }
        ),
      },
    });

    const t0 = 1_760_000_000_000;
    coord.freezeExpectedRooms({
      eventId: 'evt-batch-1',
      endsAtMs: t0 + 10_000,
      expectedRoomIds: [
        'evt-batch-1:room-0000',
        'evt-batch-1:room-0001',
        'evt-batch-1:room-0002',
      ],
      nowMs: t0,
    });
    coord.freezeExpectedRooms({
      eventId: 'evt-soon-2',
      endsAtMs: t0 + 20_000,
      expectedRoomIds: ['evt-soon-2:room-0000'],
      nowMs: t0,
    });

    // At t0 + 12_000: evt-batch-1 sweeps 2 rooms (bounded), schedules +1s continuation;
    // evt-soon-2 is still active and schedules endsAtMs + 2s (t0 + 22_000).
    // min() coalescing picks t0 + 13_000.
    const tick1 = await coord.tickLifecycle(t0 + 12_000, {
      maxRoomsPerSweep: 2,
    });
    expect(sealedRooms).toEqual([
      'evt-batch-1:room-0000',
      'evt-batch-1:room-0001',
    ]);
    expect(tick1.nextAlarmAtMs).toBe(t0 + 13_000);

    // Next tick finishes evt-batch-1 and schedules evt-soon-2's close
    const tick2 = await coord.tickLifecycle(t0 + 13_000, {
      maxRoomsPerSweep: 2,
    });
    expect(sealedRooms).toEqual([
      'evt-batch-1:room-0000',
      'evt-batch-1:room-0001',
      'evt-batch-1:room-0002',
    ]);
    expect(tick2.nextAlarmAtMs).toBe(t0 + 22_000);
    storage.close();
  });

  it('refreshes control-state freshness on commitInitProvisioning and rejects invalid endsAtMs', () => {
    const storage = new NodeSqliteAdapter(':memory:');
    const coord = new EventCoordinatorEngine({
      storage,
      roomClient: {
        sealRoom: vi.fn(),
      },
    });

    const t0 = 1_760_000_000_000;
    const endsAtMs = t0 + 600_000;

    // Invalid endsAtMs rejected with 400
    for (const badEndsAt of [
      Number.NaN,
      0,
      -5,
      1.5,
      Number.POSITIVE_INFINITY,
    ]) {
      expect(() =>
        coord.freezeExpectedRooms({
          eventId: 'evt-bad',
          endsAtMs: badEndsAt,
          expectedRoomIds: ['evt-bad:room-0000'],
          nowMs: t0,
        })
      ).toThrowError(/endsAtMs must be a positive safe integer timestamp/);
    }

    // Begin provisioning at t0, renew at t0 + 25s and t0 + 50s, commit at t0 + 70s (>60s later)
    const begin = coord.beginInitProvisioning({
      eventId: 'evt-commit-fresh',
      endsAtMs,
      expectedRoomIds: ['evt-commit-fresh:room-0000'],
      configDigest: 'digest-1',
      attemptId: 'att-1',
      nowMs: t0,
    });
    expect(begin.status).toBe('reserved');

    coord.renewInitProvisioning({
      eventId: 'evt-commit-fresh',
      attemptId: 'att-1',
      nowMs: t0 + 25_000,
    });
    coord.renewInitProvisioning({
      eventId: 'evt-commit-fresh',
      attemptId: 'att-1',
      nowMs: t0 + 50_000,
    });

    coord.commitInitProvisioning({
      eventId: 'evt-commit-fresh',
      endsAtMs,
      expectedRoomIds: ['evt-commit-fresh:room-0000'],
      configDigest: 'digest-1',
      attemptId: 'att-1',
      nowMs: t0 + 70_000,
    });

    expect(coord.getControlState('evt-commit-fresh')?.updatedAtMs).toBe(
      t0 + 70_000
    );
    expect(
      coord.getPendingLifecycleTargetMs('evt-commit-fresh', t0 + 70_000)
    ).toBe(t0 + 100_000);
    storage.close();
  });

  it('logs and backs off when sweepClose throws unexpectedly and sweeps control-state-cancelled events early', async () => {
    const storage = new NodeSqliteAdapter(':memory:');
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const sealedModes: string[] = [];
    const coord = new EventCoordinatorEngine({
      storage,
      roomClient: {
        sealRoom: vi.fn(
          async ({
            eventId,
            roomId,
            persistedCloseAtMs,
            mode,
          }): Promise<QuizRoomSealManifest> => {
            sealedModes.push(mode);
            return {
              eventId,
              roomId,
              persistedCloseAtMs,
              sealMode: mode,
              eventStatus: 'cancelled',
              attemptCount: 0,
              answerCount: 0,
              batchIds: [],
              batchCount: 0,
              roomChecksumSha256: 'f'.repeat(64),
            };
          }
        ),
      },
    });

    const t0 = 1_760_000_000_000;
    coord.freezeExpectedRooms({
      eventId: 'evt-cancelled-cs',
      endsAtMs: t0 + 120_000,
      expectedRoomIds: ['evt-cancelled-cs:room-0000'],
      nowMs: t0,
    });
    coord.setControlState('evt-cancelled-cs', {
      ...createEmptyControlState(t0, 2),
      cancelledEvents: { 'evt-cancelled-cs': { cancelledAtMs: t0 } },
    });

    // Simulate unexpected sweepClose failure on first tick
    vi.spyOn(coord, 'sweepClose').mockRejectedValueOnce(
      new Error('storage I/O failure')
    );
    const failedTick = await coord.tickLifecycle(t0 + 45_000);
    expect(coord.getControlState('evt-cancelled-cs')?.updatedAtMs).toBe(t0);
    expect(failedTick.nextAlarmAtMs).toBe(t0 + 45_000 + 15_000);
    expect(errorSpy).toHaveBeenCalledWith(
      '[EventCoordinator] tickLifecycle sweepClose failed',
      expect.objectContaining({
        eventId: 'evt-cancelled-cs',
        retryDelayMs: 15_000,
        error: 'storage I/O failure',
      })
    );

    // Next tick (still before endsAtMs) completes early cancellation sweep with mode 'cancelled'
    const cancelTick = await coord.tickLifecycle(t0 + 60_000);
    expect(cancelTick.nextAlarmAtMs).toBeNull();
    expect(sealedModes).toEqual(['cancelled']);
    expect((await coord.getSnapshot('evt-cancelled-cs')).sealMode).toBe(
      'cancelled'
    );

    errorSpy.mockRestore();
    storage.close();
  });

  it('continues untouched rooms at +1s before backing off earlier failed rooms', async () => {
    const storage = new NodeSqliteAdapter(':memory:');
    let failRoom0 = true;
    const coord = new EventCoordinatorEngine({
      storage,
      roomClient: {
        sealRoom: vi.fn(
          async ({
            eventId,
            roomId,
            persistedCloseAtMs,
            mode,
          }): Promise<QuizRoomSealManifest> => {
            if (roomId.endsWith('room-0000') && failRoom0) {
              throw new Error('room-0000 transient error');
            }
            return {
              eventId,
              roomId,
              persistedCloseAtMs,
              sealMode: mode,
              eventStatus: 'completed',
              attemptCount: 0,
              answerCount: 0,
              batchIds: [],
              batchCount: 0,
              roomChecksumSha256: 'e'.repeat(64),
            };
          }
        ),
      },
    });

    const t0 = 1_760_000_000_000;
    coord.freezeExpectedRooms({
      eventId: 'evt-untouched-1',
      endsAtMs: t0 + 10_000,
      expectedRoomIds: [
        'evt-untouched-1:room-0000',
        'evt-untouched-1:room-0001',
        'evt-untouched-1:room-0002',
        'evt-untouched-1:room-0003',
      ],
      nowMs: t0,
    });

    // Batch 1 (maxRoomsPerSweep: 2): room-0000 fails, room-0001 succeeds;
    // room-0002 and room-0003 are still untouched -> must reschedule promptly (+1s), not backoff.
    const tick1 = await coord.tickLifecycle(t0 + 12_000, {
      maxRoomsPerSweep: 2,
    });
    expect(tick1.nextAlarmAtMs).toBe(t0 + 13_000);

    // Batch 2: room-0002 and room-0003 succeed; now ONLY failed room-0000 remains -> backs off 15s.
    const tick2 = await coord.tickLifecycle(t0 + 13_000, {
      maxRoomsPerSweep: 2,
    });
    expect(tick2.nextAlarmAtMs).toBe(t0 + 13_000 + 15_000);

    // Batch 3: room-0000 recovers -> fully sealed, no more alarms.
    failRoom0 = false;
    const tick3 = await coord.tickLifecycle(t0 + 28_000, {
      maxRoomsPerSweep: 2,
    });
    expect(tick3.nextAlarmAtMs).toBeNull();
    expect((await coord.getSnapshot('evt-untouched-1')).allRoomsSealed).toBe(
      true
    );
    storage.close();
  });
});
