import type { QuizPrivateResultRecord } from './contracts';
import {
  type MaterializeShardsPayload,
  parseMaterializeShardsPayload,
} from './materialize-shards-validation';
import {
  computeResultShardIndex,
  type PublishedShardEventMetadata,
} from './result-shard';

export { type MaterializeShardsPayload, parseMaterializeShardsPayload };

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

const MAX_RECORDS_PER_SHARD_CALL = 250;
const SHARD_FANOUT_CONCURRENCY = 24;

export async function orchestrateMaterializeShards(
  payload: MaterializeShardsPayload,
  deps: MaterializeShardsDeps
): Promise<MaterializeShardsResult> {
  const {
    eventMeta,
    records,
    initializeEmptyShards = true,
    skipEmptyAttemptShards = false,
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
      if (!skipEmptyAttemptShards) {
        const attemptShardName = `attempt-shard:${s}`;
        if (!attemptShards.has(attemptShardName)) {
          attemptShards.set(attemptShardName, []);
        }
      }
      const eventShardName = `${eventMeta.eventId}:shard:${s}`;
      if (!eventShards.has(eventShardName)) {
        eventShards.set(eventShardName, []);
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
