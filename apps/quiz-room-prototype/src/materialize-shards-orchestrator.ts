import { type QuizPrivateResultRecord, QuizRoomError } from './contracts';
import {
  computeResultShardIndex,
  type PublishedShardEventMetadata,
} from './result-shard';

export interface MaterializeShardsPayload {
  eventMeta: PublishedShardEventMetadata;
  records: QuizPrivateResultRecord[];
  initializeEmptyShards?: boolean;
}

export interface MaterializeShardsResult {
  ok: true;
  eventId: string;
  shardCount: number;
  attemptShardsUpdated: number;
  eventShardsUpdated: number;
  recordsMaterialized: number;
}

export interface MaterializeShardsDeps {
  shardCount: number;
  materializeShard: (
    shardName: string,
    eventMeta: PublishedShardEventMetadata,
    records: QuizPrivateResultRecord[]
  ) => Promise<void>;
}

const MAX_RECORDS_PER_REQUEST = 2_000;
const SHARD_FANOUT_CONCURRENCY = 8;

export function parseMaterializeShardsPayload(
  raw: unknown
): MaterializeShardsPayload {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new QuizRoomError(
      'QUIZ_INVALID_INPUT',
      'Materialize shards payload must be a JSON object',
      400
    );
  }
  const obj = raw as Record<string, unknown>;
  const eventMeta = obj.eventMeta as PublishedShardEventMetadata | undefined;
  if (
    !eventMeta ||
    typeof eventMeta !== 'object' ||
    typeof eventMeta.eventId !== 'string' ||
    eventMeta.eventId.trim().length === 0 ||
    typeof eventMeta.merchantId !== 'string' ||
    eventMeta.merchantId.trim().length === 0 ||
    !Array.isArray(eventMeta.top100)
  ) {
    throw new QuizRoomError(
      'QUIZ_INVALID_INPUT',
      'eventMeta with eventId, merchantId, and top100 array is required',
      400
    );
  }
  if (!Array.isArray(obj.records)) {
    throw new QuizRoomError(
      'QUIZ_INVALID_INPUT',
      'records must be an array',
      400
    );
  }
  if (obj.records.length > MAX_RECORDS_PER_REQUEST) {
    throw new QuizRoomError(
      'QUIZ_INVALID_INPUT',
      `records exceeds maximum batch size of ${MAX_RECORDS_PER_REQUEST}`,
      400
    );
  }
  const records = obj.records as QuizPrivateResultRecord[];
  for (const record of records) {
    if (
      !record ||
      typeof record !== 'object' ||
      typeof record.attemptId !== 'string' ||
      record.attemptId.trim().length === 0 ||
      typeof record.userId !== 'string' ||
      record.userId.trim().length === 0 ||
      record.eventId !== eventMeta.eventId
    ) {
      throw new QuizRoomError(
        'QUIZ_INVALID_INPUT',
        'Each record must include attemptId, userId, and matching eventId',
        400
      );
    }
  }
  return {
    eventMeta,
    records,
    initializeEmptyShards:
      typeof obj.initializeEmptyShards === 'boolean'
        ? obj.initializeEmptyShards
        : true,
  };
}

export async function orchestrateMaterializeShards(
  payload: MaterializeShardsPayload,
  deps: MaterializeShardsDeps
): Promise<MaterializeShardsResult> {
  const { eventMeta, records, initializeEmptyShards = true } = payload;
  const { shardCount, materializeShard } = deps;
  const attemptShards = new Map<string, QuizPrivateResultRecord[]>();
  const eventShards = new Map<string, QuizPrivateResultRecord[]>();

  const push = (
    map: Map<string, QuizPrivateResultRecord[]>,
    key: string,
    record: QuizPrivateResultRecord
  ) => {
    const existing = map.get(key);
    if (existing) {
      existing.push(record);
    } else {
      map.set(key, [record]);
    }
  };

  for (const record of records) {
    const [attemptIdx, eventIdx] = await Promise.all([
      computeResultShardIndex(record.attemptId, record.userId, shardCount),
      computeResultShardIndex(eventMeta.eventId, record.userId, shardCount),
    ]);
    push(attemptShards, `attempt-shard:${attemptIdx}`, record);
    push(eventShards, `${eventMeta.eventId}:shard:${eventIdx}`, record);
  }

  if (initializeEmptyShards) {
    for (let s = 0; s < shardCount; s += 1) {
      const shardName = `${eventMeta.eventId}:shard:${s}`;
      if (!eventShards.has(shardName)) {
        eventShards.set(shardName, []);
      }
    }
  }

  const tasks: [string, QuizPrivateResultRecord[]][] = [
    ...attemptShards.entries(),
    ...eventShards.entries(),
  ];

  for (let i = 0; i < tasks.length; i += SHARD_FANOUT_CONCURRENCY) {
    const slice = tasks.slice(i, i + SHARD_FANOUT_CONCURRENCY);
    await Promise.all(
      slice.map(([shardName, shardRecords]) =>
        materializeShard(shardName, eventMeta, shardRecords)
      )
    );
  }

  return {
    ok: true,
    eventId: eventMeta.eventId,
    shardCount,
    attemptShardsUpdated: attemptShards.size,
    eventShardsUpdated: eventShards.size,
    recordsMaterialized: records.length,
  };
}
