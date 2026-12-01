import { describe, expect, it } from 'vitest';
import { type QuizEventConfig, QuizRoomError } from '../src/contracts';
import {
  type RoomInitAlarmState,
  resolveRoomInitializeTransition,
} from '../src/room-init-lifecycle';

function makeConfig(
  status: QuizEventConfig['status'] = 'active'
): QuizEventConfig {
  const nowMs = 1_700_000_000_000;
  return {
    eventId: 'evt-1',
    merchantId: 'merch-1',
    mode: 'live',
    contractVersion: 2,
    rulesVersion: 'live-v1',
    questionCount: 1,
    timePerQuestionSeconds: 15,
    maxAttempts: 1,
    startsAtMs: nowMs,
    endsAtMs: nowMs + 60_000,
    status,
    slots: [],
  };
}

function makeAlarm(
  overrides?: Partial<RoomInitAlarmState>
): RoomInitAlarmState {
  return {
    nextScoreboardTickMs: null,
    nextFlushTickMs: null,
    sealed: false,
    persistedCloseAtMs: null,
    sealMode: null,
    eventStatus: 'active',
    retentionExpiresAtMs: null,
    nextBatchSeq: 1,
    ...overrides,
  };
}

describe('resolveRoomInitializeTransition', () => {
  it('initializes fresh alarm state and records provisioning epoch', () => {
    const res = resolveRoomInitializeTransition({
      roomId: 'evt-1:room-0',
      config: makeConfig('active'),
      existingAlarm: null,
      lastEpoch: null,
      provisioningEpoch: 2,
    });
    expect(res.nextEpoch).toBe(2);
    expect(res.nextAlarmState).toEqual(makeAlarm({ eventStatus: 'active' }));
  });

  it('updates eventStatus on unsealed retry and accepts equal or higher epoch', () => {
    const res = resolveRoomInitializeTransition({
      roomId: 'evt-1:room-0',
      config: makeConfig('cancelled'),
      existingAlarm: makeAlarm({ nextBatchSeq: 4 }),
      lastEpoch: 2,
      provisioningEpoch: 3,
    });
    expect(res.nextEpoch).toBe(3);
    expect(res.nextAlarmState.eventStatus).toBe('cancelled');
    expect(res.nextAlarmState.nextBatchSeq).toBe(4);
  });

  it('rejects sealed rooms, stale epochs, and headerless re-init after epoch fencing', () => {
    expect(() =>
      resolveRoomInitializeTransition({
        roomId: 'evt-1:room-0',
        config: makeConfig(),
        existingAlarm: makeAlarm({ sealed: true }),
        lastEpoch: 2,
        provisioningEpoch: 3,
      })
    ).toThrow(QuizRoomError);

    expect(() =>
      resolveRoomInitializeTransition({
        roomId: 'evt-1:room-0',
        config: makeConfig(),
        existingAlarm: makeAlarm(),
        lastEpoch: 3,
        provisioningEpoch: 2,
      })
    ).toThrow(/stale provisioning epoch/i);

    expect(() =>
      resolveRoomInitializeTransition({
        roomId: 'evt-1:room-0',
        config: makeConfig(),
        existingAlarm: makeAlarm(),
        lastEpoch: 3,
      })
    ).toThrow(/requires a provisioning epoch/i);
  });
});
