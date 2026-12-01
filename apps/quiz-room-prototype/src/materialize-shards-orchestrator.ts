import { type QuizPrivateResultRecord, QuizRoomError } from './contracts';
import {
  computeResultShardIndex,
  type PublishedShardEventMetadata,
} from './result-shard';

export interface MaterializeShardsPayload {
  eventMeta: PublishedShardEventMetadata;
  records: QuizPrivateResultRecord[];
  initializeEmptyShards?: boolean;
  publishMetadata?: boolean;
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
    records: QuizPrivateResultRecord[],
    publishMetadata: boolean
  ) => Promise<void>;
}

const MAX_RECORDS_PER_REQUEST = 2_000;
const MAX_RECORDS_PER_SHARD_CALL = 250;
const MAX_TOP100_ENTRIES = 100;
const SHARD_FANOUT_CONCURRENCY = 8;

function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}

function isPositiveFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0;
}

function isNonNegativeFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0;
}

function isPositiveInteger(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value > 0;
}

function isNonNegativeInteger(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0;
}

function validateTop100Entry(entry: unknown, index: number): void {
  if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
    throw new QuizRoomError(
      'QUIZ_INVALID_INPUT',
      `eventMeta.top100[${index}] must be an object`,
      400
    );
  }
  const row = entry as Record<string, unknown>;
  if (
    !isNonEmptyString(row.attemptId) ||
    !isNonEmptyString(row.customerId) ||
    !isNonEmptyString(row.userId) ||
    !isNonEmptyString(row.leaderboardUsername) ||
    !isPositiveInteger(row.rank) ||
    !isNonNegativeFiniteNumber(row.score) ||
    !isNonEmptyString(row.status) ||
    !(
      row.submittedAtMs === null || isNonNegativeFiniteNumber(row.submittedAtMs)
    ) ||
    !(
      row.totalTimeSeconds === null ||
      isNonNegativeFiniteNumber(row.totalTimeSeconds)
    )
  ) {
    throw new QuizRoomError(
      'QUIZ_INVALID_INPUT',
      `eventMeta.top100[${index}] has invalid field types`,
      400
    );
  }
}

function validateEventMeta(raw: unknown): PublishedShardEventMetadata {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new QuizRoomError(
      'QUIZ_INVALID_INPUT',
      'eventMeta must be a JSON object',
      400
    );
  }
  const meta = raw as Record<string, unknown>;
  if (
    !isNonEmptyString(meta.eventId) ||
    !isNonEmptyString(meta.merchantId) ||
    (meta.mode !== 'test' && meta.mode !== 'live') ||
    (meta.eventStatus !== 'completed' && meta.eventStatus !== 'cancelled') ||
    !isPositiveFiniteNumber(meta.publishedAtMs) ||
    !isPositiveFiniteNumber(meta.endsAtMs) ||
    !isNonNegativeInteger(meta.participantCount) ||
    !isPositiveFiniteNumber(meta.retentionExpiresAtMs) ||
    !Array.isArray(meta.top100) ||
    meta.top100.length > MAX_TOP100_ENTRIES
  ) {
    throw new QuizRoomError(
      'QUIZ_INVALID_INPUT',
      'eventMeta is missing required fields or has invalid types',
      400
    );
  }
  for (let i = 0; i < meta.top100.length; i += 1) {
    validateTop100Entry(meta.top100[i], i);
  }
  return raw as PublishedShardEventMetadata;
}

function validateRecord(
  raw: unknown,
  eventMeta: PublishedShardEventMetadata,
  index: number
): void {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new QuizRoomError(
      'QUIZ_INVALID_INPUT',
      `records[${index}] must be an object`,
      400
    );
  }
  const record = raw as Record<string, unknown>;
  if (
    record.eventId !== eventMeta.eventId ||
    record.merchantId !== eventMeta.merchantId
  ) {
    throw new QuizRoomError(
      'QUIZ_INVALID_INPUT',
      'Each record must include matching eventId and merchantId',
      400
    );
  }
  if (
    !isNonEmptyString(record.attemptId) ||
    !isNonEmptyString(record.userId) ||
    !isNonEmptyString(record.customerId) ||
    !isNonEmptyString(record.leaderboardUsername) ||
    !isPositiveInteger(record.rank) ||
    !isNonNegativeFiniteNumber(record.score) ||
    !isPositiveInteger(record.totalQuestions) ||
    (record.attemptStatus !== 'submitted' &&
      record.attemptStatus !== 'scored') ||
    !isNonNegativeFiniteNumber(record.submittedAtMs) ||
    !isNonNegativeFiniteNumber(record.totalTimeSeconds) ||
    typeof record.hasAward !== 'boolean' ||
    !isPositiveFiniteNumber(record.retentionExpiresAtMs)
  ) {
    throw new QuizRoomError(
      'QUIZ_INVALID_INPUT',
      `records[${index}] has invalid field types`,
      400
    );
  }
}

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
  const eventMeta = validateEventMeta(obj.eventMeta);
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
  for (let i = 0; i < obj.records.length; i += 1) {
    validateRecord(obj.records[i], eventMeta, i);
  }
  const records = obj.records as QuizPrivateResultRecord[];
  return {
    eventMeta,
    records,
    initializeEmptyShards:
      typeof obj.initializeEmptyShards === 'boolean'
        ? obj.initializeEmptyShards
        : true,
    publishMetadata:
      typeof obj.publishMetadata === 'boolean' ? obj.publishMetadata : true,
  };
}

export async function orchestrateMaterializeShards(
  payload: MaterializeShardsPayload,
  deps: MaterializeShardsDeps
): Promise<MaterializeShardsResult> {
  const {
    eventMeta,
    records,
    initializeEmptyShards = true,
    publishMetadata = true,
  } = payload;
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

  if (publishMetadata && initializeEmptyShards) {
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
      slice.map(async ([shardName, shardRecords]) => {
        if (shardRecords.length <= MAX_RECORDS_PER_SHARD_CALL) {
          await materializeShard(
            shardName,
            eventMeta,
            shardRecords,
            publishMetadata
          );
          return;
        }
        for (
          let offset = 0;
          offset < shardRecords.length;
          offset += MAX_RECORDS_PER_SHARD_CALL
        ) {
          const batch = shardRecords.slice(
            offset,
            offset + MAX_RECORDS_PER_SHARD_CALL
          );
          const isFinalBatch =
            offset + MAX_RECORDS_PER_SHARD_CALL >= shardRecords.length;
          await materializeShard(
            shardName,
            eventMeta,
            batch,
            publishMetadata && isFinalBatch
          );
        }
      })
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
