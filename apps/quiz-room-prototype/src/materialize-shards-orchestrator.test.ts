import { describe, expect, it } from 'vitest';
import type { QuizPrivateResultRecord } from './contracts';
import {
  orchestrateMaterializeShards,
  parseMaterializeShardsPayload,
} from './materialize-shards-orchestrator';
import type { PublishedShardEventMetadata } from './result-shard';

function sampleEventMeta(): PublishedShardEventMetadata {
  return {
    eventId: '11111111-1111-4111-8111-111111111111',
    merchantId: '22222222-2222-4222-8222-222222222222',
    mode: 'test',
    eventStatus: 'completed',
    publishedAtMs: 1_760_000_000_000,
    endsAtMs: 1_759_999_990_000,
    participantCount: 2,
    top100: [],
    retentionExpiresAtMs: 1_760_604_800_000,
  };
}

function sampleRecord(index: number): QuizPrivateResultRecord {
  return {
    eventId: '11111111-1111-4111-8111-111111111111',
    merchantId: '22222222-2222-4222-8222-222222222222',
    attemptId: `attempt-${index}`,
    userId: `user-${index}`,
    customerId: `customer-${index}`,
    leaderboardUsername: `Player${index}`,
    rank: index,
    score: 10 - index,
    totalQuestions: 10,
    attemptStatus: 'scored',
    submittedAtMs: 1_759_999_900_000 + index * 1000,
    totalTimeSeconds: 20 + index,
    hasAward: index === 1,
    retentionExpiresAtMs: 1_760_604_800_000,
  };
}

describe('orchestrateMaterializeShards', () => {
  it('shards records and publishes metadata to all attempt and event shards on commit', async () => {
    const calls: Array<{
      shardName: string;
      count: number;
      publishMetadata: boolean;
    }> = [];
    const payload = parseMaterializeShardsPayload({
      eventMeta: sampleEventMeta(),
      records: [sampleRecord(1), sampleRecord(2)],
    });

    const result = await orchestrateMaterializeShards(payload, {
      shardCount: 4,
      materializeShard: async (shardName, _meta, records, publishMetadata) => {
        calls.push({ shardName, count: records.length, publishMetadata });
      },
    });

    expect(result.ok).toBe(true);
    expect(result.attemptShardsUpdated).toBe(4);
    expect(result.eventShardsUpdated).toBe(4);
    expect(result.recordsMaterialized).toBe(2);
    expect(calls.filter((c) => c.shardName.includes(':shard:')).length).toBe(4);
    expect(
      calls.filter((c) => c.shardName.startsWith('attempt-shard:')).length
    ).toBe(4);
    expect(calls.every((c) => c.publishMetadata)).toBe(true);
    expect(
      calls
        .filter((c) => c.shardName.startsWith('attempt-shard:'))
        .reduce((sum, c) => sum + c.count, 0)
    ).toBe(2);
  });

  it('stages records without seeding empty shards when publishMetadata is false', async () => {
    const calls: Array<{ shardName: string; publishMetadata: boolean }> = [];
    const payload = parseMaterializeShardsPayload({
      eventMeta: sampleEventMeta(),
      records: [sampleRecord(1)],
      publishMetadata: false,
      initializeEmptyShards: false,
    });

    const result = await orchestrateMaterializeShards(payload, {
      shardCount: 4,
      materializeShard: async (shardName, _meta, _records, publishMetadata) => {
        calls.push({ shardName, publishMetadata });
      },
    });

    expect(result.attemptShardsUpdated).toBe(1);
    expect(result.eventShardsUpdated).toBe(1);
    expect(calls.every((c) => !c.publishMetadata)).toBe(true);
  });

  it('skips empty attempt shards on single-page commits while seeding all event shards', async () => {
    const calls: string[] = [];
    const payload = parseMaterializeShardsPayload({
      eventMeta: sampleEventMeta(),
      records: [sampleRecord(1)],
      publishMetadata: true,
      initializeEmptyShards: true,
      skipEmptyAttemptShards: true,
    });

    const result = await orchestrateMaterializeShards(payload, {
      shardCount: 4,
      materializeShard: async (shardName) => {
        calls.push(shardName);
      },
    });

    expect(result.attemptShardsUpdated).toBe(1);
    expect(result.eventShardsUpdated).toBe(4);
    expect(
      calls.filter((name) => name.startsWith('attempt-shard:'))
    ).toHaveLength(1);
    expect(calls.filter((name) => name.includes(':shard:'))).toHaveLength(4);
  });
});
