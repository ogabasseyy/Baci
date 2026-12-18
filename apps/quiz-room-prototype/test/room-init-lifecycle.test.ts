import { describe, expect, it } from 'vitest';
import { type QuizEventConfig, QuizRoomError } from '../src/contracts';
import {
  createEmptyControlState,
  QuizControlStateStore,
} from '../src/control-state';
import { NodeSqliteAdapter } from '../src/node-sqlite-adapter';
import { QuizRoomEngine } from '../src/room-do';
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

  it('reschedules room alarm on QuizRoomEngine retry and fences stale epochs / sealed rooms', async () => {
    const storage = new NodeSqliteAdapter(':memory:');
    const controlState = new QuizControlStateStore();
    controlState.applySnapshot(createEmptyControlState(Date.now(), 1));
    const room = new QuizRoomEngine({
      roomId: 'evt-retry:room-0000',
      storage,
      controlState,
    });
    const config = makeConfig('active');

    room.initialize(config, 1);
    expect(room.getNextAlarmMs()).toBe(config.endsAtMs);

    const later = config.endsAtMs + 120_000;
    room.initialize({ ...config, endsAtMs: later }, 2);
    expect(room.getNextAlarmMs()).toBe(later);

    // Stale epoch 1 and headerless re-init are rejected without clobbering later alarm
    expect(() => room.initialize(config, 1)).toThrow(/stale provisioning/i);
    expect(() => room.initialize(config)).toThrow(/requires a provisioning/i);
    expect(room.getNextAlarmMs()).toBe(later);

    const earlier = config.endsAtMs - 15_000;
    room.initialize({ ...config, endsAtMs: earlier }, 2);
    expect(room.getNextAlarmMs()).toBe(earlier);

    await room.seal(earlier, 'scheduled_ends_at');
    expect(() => room.initialize({ ...config, endsAtMs: later }, 3)).toThrow(
      /already sealed/i
    );
  });
});
