import { describe, expect, it } from 'vitest';
import type { QuizPrivateResultRecord } from '../src/contracts';
import {
  createEmptyControlState,
  QuizControlStateStore,
} from '../src/control-state';
import {
  orchestrateMaterializeShards,
  parseMaterializeShardsPayload,
} from '../src/materialize-shards-orchestrator';
import { NodeSqliteAdapter } from '../src/node-sqlite-adapter';
import {
  authenticateResultShardReader,
  RESULT_READ_TICKET_GRACE_MS,
} from '../src/result-read-auth';
import {
  type PublishedShardEventMetadata,
  ResultShardEngine,
} from '../src/result-shard';
import { signAdmissionTicket } from '../src/ticket';

const TICKET_SECRET = 'test-ticket-secret-32-chars-minimum!';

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

describe('authenticateResultShardReader', () => {
  it('accepts a valid X-Baci-Quiz-Ticket within the 7-day post-expiry read grace window', async () => {
    const expiresAtMs = 1_760_000_000_000;
    const token = await signAdmissionTicket(
      {
        userId: 'user-1',
        customerId: 'customer-1',
        merchantId: '22222222-2222-4222-8222-222222222222',
        eventId: '11111111-1111-4111-8111-111111111111',
        roomId: 'room-0001',
        deviceHash: 'device-1',
        leaderboardUsername: 'Player1',
        expiresAtMs,
      },
      TICKET_SECRET
    );

    const request = new Request(
      'https://edge.example/api/quiz/leaderboard?eventId=11111111-1111-4111-8111-111111111111',
      {
        headers: { 'X-Baci-Quiz-Ticket': token },
      }
    );

    const caller = await authenticateResultShardReader(
      request,
      { QUIZ_TICKET_SECRET: TICKET_SECRET },
      {
        expectedEventId: '11111111-1111-4111-8111-111111111111',
        nowMs: expiresAtMs + 60 * 60 * 1000,
      }
    );

    expect(caller.userId).toBe('user-1');
    expect(caller.customerId).toBe('customer-1');
    expect(caller.merchantId).toBe('22222222-2222-4222-8222-222222222222');
    expect(caller.eventId).toBe('11111111-1111-4111-8111-111111111111');
  });

  it('rejects a ticket past the 7-day read grace window', async () => {
    const expiresAtMs = 1_760_000_000_000;
    const token = await signAdmissionTicket(
      {
        userId: 'user-1',
        customerId: 'customer-1',
        merchantId: '22222222-2222-4222-8222-222222222222',
        eventId: '11111111-1111-4111-8111-111111111111',
        roomId: 'room-0001',
        deviceHash: 'device-1',
        leaderboardUsername: 'Player1',
        expiresAtMs,
      },
      TICKET_SECRET
    );

    const request = new Request(
      'https://edge.example/api/quiz/attempts/a1/result',
      {
        headers: { 'X-Baci-Quiz-Ticket': token },
      }
    );

    await expect(
      authenticateResultShardReader(
        request,
        { QUIZ_TICKET_SECRET: TICKET_SECRET },
        { nowMs: expiresAtMs + RESULT_READ_TICKET_GRACE_MS + 1 }
      )
    ).rejects.toMatchObject({ code: 'QUIZ_TICKET_EXPIRED', status: 401 });
  });
});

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

describe('ResultShardEngine ticket event scoping', () => {
  it('rejects cross-event admission ticket reads and allows matching eventId', async () => {
    const meta = sampleEventMeta();
    const record = sampleRecord(2);
    const controlState = new QuizControlStateStore(
      createEmptyControlState(meta.publishedAtMs, 1)
    );
    const storage = new NodeSqliteAdapter(':memory:');
    const shard = new ResultShardEngine({
      shardIndex: 0,
      storage,
      controlState,
    });
    shard.materializeResultsBatch(meta, [record]);

    await expect(
      shard.getAttemptResult({
        attemptId: record.attemptId,
        callerUserId: record.userId,
        expectedEventId: '99999999-9999-4999-8999-999999999999',
        nowMs: meta.publishedAtMs + 1_000,
      })
    ).rejects.toMatchObject({
      code: 'QUIZ_EVENT_MISMATCH',
      status: 403,
    });

    const okResult = await shard.getAttemptResult({
      attemptId: record.attemptId,
      callerUserId: record.userId,
      expectedEventId: meta.eventId,
      nowMs: meta.publishedAtMs + 1_000,
    });
    expect(okResult.availability).toBe('final');
    storage.close();
  });

  it('stages records without publishing event metadata when publishMetadata is false', async () => {
    const meta = sampleEventMeta();
    const record = sampleRecord(2);
    const controlState = new QuizControlStateStore(
      createEmptyControlState(meta.publishedAtMs, 1)
    );
    const storage = new NodeSqliteAdapter(':memory:');
    const shard = new ResultShardEngine({
      shardIndex: 0,
      storage,
      controlState,
    });

    shard.materializeResultsBatch(meta, [record], { publishMetadata: false });
    const stagedBoard = await shard.getPublishedLeaderboard({
      eventId: meta.eventId,
      callerMerchantId: meta.merchantId,
      callerCustomerId: record.customerId,
      callerUserId: record.userId,
    });
    expect(stagedBoard.status).toBe('live_hidden');

    shard.materializeResultsBatch(meta, [], { publishMetadata: true });
    const publishedBoard = await shard.getPublishedLeaderboard({
      eventId: meta.eventId,
      callerMerchantId: meta.merchantId,
      callerCustomerId: record.customerId,
      callerUserId: record.userId,
    });
    expect(publishedBoard.status).toBe('published');
    storage.close();
  });
});
