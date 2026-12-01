import { describe, expect, it } from 'vitest';
import type { QuizPrivateResultRecord } from './contracts';
import { parseMaterializeShardsPayload } from './materialize-shards-validation';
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

describe('parseMaterializeShardsPayload', () => {
  it('defaults omitted boolean flags to true and rejects non-boolean values', () => {
    const valid = parseMaterializeShardsPayload({
      eventMeta: sampleEventMeta(),
      records: [sampleRecord(1)],
    });
    expect(valid.initializeEmptyShards).toBe(true);
    expect(valid.publishMetadata).toBe(true);

    expect(() =>
      parseMaterializeShardsPayload({
        eventMeta: sampleEventMeta(),
        records: [],
        publishMetadata: 'false',
      })
    ).toThrow(/publishMetadata must be a boolean/);

    expect(() =>
      parseMaterializeShardsPayload({
        eventMeta: sampleEventMeta(),
        records: [],
        initializeEmptyShards: 0,
      })
    ).toThrow(/initializeEmptyShards must be a boolean/);
  });

  it('rejects records whose eventId or merchantId does not match eventMeta', () => {
    expect(() =>
      parseMaterializeShardsPayload({
        eventMeta: sampleEventMeta(),
        records: [{ ...sampleRecord(1), eventId: 'other-event' }],
      })
    ).toThrow(/matching eventId/);

    expect(() =>
      parseMaterializeShardsPayload({
        eventMeta: sampleEventMeta(),
        records: [{ ...sampleRecord(1), merchantId: 'other-merchant' }],
      })
    ).toThrow(/matching eventId and merchantId/);
  });

  it('rejects invalid numeric fields, eventMeta fields, and malformed top100 entries', () => {
    expect(() =>
      parseMaterializeShardsPayload({
        eventMeta: sampleEventMeta(),
        records: [{ ...sampleRecord(1), rank: 0 }],
      })
    ).toThrow(/invalid field types/);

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
