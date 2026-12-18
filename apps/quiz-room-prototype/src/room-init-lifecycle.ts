import {
  type QuizEventConfig,
  QuizRoomError,
  type QuizRoomSealMode,
} from './contracts';

export interface RoomInitAlarmState {
  nextScoreboardTickMs: number | null;
  nextFlushTickMs: number | null;
  sealed: boolean;
  persistedCloseAtMs: number | null;
  sealMode: QuizRoomSealMode | null;
  eventStatus: 'active' | 'completed' | 'cancelled';
  retentionExpiresAtMs: number | null;
  nextBatchSeq: number;
}

export interface RoomInitializeTransition<T extends RoomInitAlarmState> {
  nextAlarmState: T;
  nextEpoch?: number;
}

export function resolveRoomInitializeTransition<
  T extends RoomInitAlarmState,
>(params: {
  roomId: string;
  config: QuizEventConfig;
  existingAlarm: T | null;
  lastEpoch: number | null;
  provisioningEpoch?: number;
}): RoomInitializeTransition<T> {
  const { roomId, config, existingAlarm, lastEpoch, provisioningEpoch } =
    params;
  if (existingAlarm?.sealed) {
    throw new QuizRoomError(
      'QUIZ_ROOM_ALREADY_SEALED',
      `Room ${roomId} is already sealed and cannot be re-initialized`,
      409
    );
  }
  let nextEpoch: number | undefined;
  if (provisioningEpoch !== undefined) {
    if (lastEpoch !== null && provisioningEpoch < lastEpoch) {
      throw new QuizRoomError(
        'QUIZ_ROOM_STALE_INIT_EPOCH',
        `Room ${roomId} rejected stale provisioning epoch ${provisioningEpoch} (< ${lastEpoch})`,
        409
      );
    }
    nextEpoch = provisioningEpoch;
  } else if (lastEpoch !== null) {
    throw new QuizRoomError(
      'QUIZ_ROOM_STALE_INIT_EPOCH',
      `Room ${roomId} requires a provisioning epoch >= ${lastEpoch}`,
      409
    );
  }

  const eventStatus: 'active' | 'cancelled' =
    config.status === 'cancelled' ? 'cancelled' : 'active';
  const nextAlarmState = (
    existingAlarm
      ? { ...existingAlarm, eventStatus }
      : {
          nextScoreboardTickMs: null,
          nextFlushTickMs: null,
          sealed: false,
          persistedCloseAtMs: null,
          sealMode: null,
          eventStatus,
          retentionExpiresAtMs: null,
          nextBatchSeq: 1,
        }
  ) as T;

  return nextEpoch !== undefined
    ? { nextAlarmState, nextEpoch }
    : { nextAlarmState };
}
