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
  it('shards records into attempt and event shards and initializes all empty event shards', async () => {
    const calls: Array<{ shardName: string; count: number }> = [];
    const payload = parseMaterializeShardsPayload({
      eventMeta: sampleEventMeta(),
      records: [sampleRecord(1), sampleRecord(2)],
    });

    const result = await orchestrateMaterializeShards(payload, {
      shardCount: 4,
      materializeShard: async (shardName, _meta, records) => {
        calls.push({ shardName, count: records.length });
      },
    });

    expect(result.ok).toBe(true);
    expect(result.eventShardsUpdated).toBe(4);
    expect(result.recordsMaterialized).toBe(2);
    expect(calls.filter((c) => c.shardName.includes(':shard:')).length).toBe(4);
    expect(
      calls
        .filter((c) => c.shardName.startsWith('attempt-shard:'))
        .reduce((sum, c) => sum + c.count, 0)
    ).toBe(2);
  });

  it('rejects records whose eventId does not match eventMeta.eventId', () => {
    const bad = { ...sampleRecord(1), eventId: 'other-event' };
    expect(() =>
      parseMaterializeShardsPayload({
        eventMeta: sampleEventMeta(),
        records: [bad],
      })
    ).toThrow(/matching eventId/);
  });

  it('rejects records with mismatched merchantId or invalid numeric fields', () => {
    const wrongMerchant = { ...sampleRecord(1), merchantId: 'other-merchant' };
    expect(() =>
      parseMaterializeShardsPayload({
        eventMeta: sampleEventMeta(),
        records: [wrongMerchant],
      })
    ).toThrow(/matching eventId and merchantId/);

    const badRank = { ...sampleRecord(1), rank: 0 };
    expect(() =>
      parseMaterializeShardsPayload({
        eventMeta: sampleEventMeta(),
        records: [badRank],
      })
    ).toThrow(/invalid field types/);
  });

  it('rejects invalid eventMeta fields and malformed top100 entries', () => {
    expect(() =>
      parseMaterializeShardsPayload({
        eventMeta: { ...sampleEventMeta(), mode: 'invalid' },
        records: [],
      })
    ).toThrow(/eventMeta/);

    expect(() =>
      parseMaterializeShardsPayload({
        eventMeta: {
          ...sampleEventMeta(),
          top100: [{ attemptId: 'a1', rank: -1 }],
        },
        records: [],
      })
    ).toThrow(/top100\[0\]/);
  });
});
