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
});
