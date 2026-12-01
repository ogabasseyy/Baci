import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  type EdgeShardEventMetadata,
  type EdgeShardResultRecord,
  publishQuizResultShardsToEdge,
} from './quiz-edge-publish-shards';

const EVENT_META: EdgeShardEventMetadata = {
  eventId: '11111111-1111-4111-8111-111111111111',
  merchantId: '22222222-2222-4222-8222-222222222222',
  mode: 'test',
  eventStatus: 'completed',
  publishedAtMs: 1_760_000_000_000,
  endsAtMs: 1_759_999_990_000,
  participantCount: 3,
  top100: [],
  retentionExpiresAtMs: 1_760_604_800_000,
};

function makeRecord(n: number): EdgeShardResultRecord {
  return {
    eventId: EVENT_META.eventId,
    merchantId: EVENT_META.merchantId,
    attemptId: `attempt-${n}`,
    userId: `user-${n}`,
    customerId: `customer-${n}`,
    leaderboardUsername: `Player${n}`,
    rank: n,
    score: 10 - n,
    totalQuestions: 10,
    attemptStatus: 'scored',
    submittedAtMs: 1_759_999_900_000 + n * 1000,
    totalTimeSeconds: 15 + n,
    hasAward: n === 1,
    retentionExpiresAtMs: EVENT_META.retentionExpiresAtMs,
  };
}

describe('publishQuizResultShardsToEdge', () => {
  const originalUrl = process.env.QUIZ_EDGE_WORKER_URL;
  const originalSecret = process.env.QUIZ_INTERNAL_COORDINATOR_SECRET;

  beforeEach(() => {
    process.env.QUIZ_EDGE_WORKER_URL = 'https://quiz-edge.example.workers.dev';
    process.env.QUIZ_INTERNAL_COORDINATOR_SECRET = 'coord-secret-123';
  });

  afterEach(() => {
    process.env.QUIZ_EDGE_WORKER_URL = originalUrl;
    process.env.QUIZ_INTERNAL_COORDINATOR_SECRET = originalSecret;
  });

  it('stages earlier chunks without publishing metadata and only commits on the final chunk', async () => {
    const fetchMock = vi.fn(
      async () => new Response('{"ok":true}', { status: 200 })
    );

    const result = await publishQuizResultShardsToEdge(
      {
        eventMeta: EVENT_META,
        records: [makeRecord(1), makeRecord(2), makeRecord(3)],
      },
      { fetchImpl: fetchMock as unknown as typeof fetch, chunkSize: 2 }
    );

    expect(result).toEqual({
      published: true,
      chunksSent: 2,
      recordsMaterialized: 3,
    });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    const firstBody = JSON.parse(
      String((fetchMock.mock.calls[0]?.[1] as RequestInit).body)
    );
    const secondBody = JSON.parse(
      String((fetchMock.mock.calls[1]?.[1] as RequestInit).body)
    );
    expect(firstBody.initializeEmptyShards).toBe(false);
    expect(firstBody.publishMetadata).toBe(false);
    expect(firstBody.records).toHaveLength(2);
    expect(secondBody.initializeEmptyShards).toBe(true);
    expect(secondBody.publishMetadata).toBe(true);
    expect(secondBody.records).toHaveLength(1);
  });

  it('no-ops cleanly when edge worker env is not configured', async () => {
    delete process.env.QUIZ_EDGE_WORKER_URL;
    const fetchMock = vi.fn();

    const result = await publishQuizResultShardsToEdge(
      { eventMeta: EVENT_META, records: [makeRecord(1)] },
      { fetchImpl: fetchMock as unknown as typeof fetch }
    );

    expect(result.published).toBe(false);
    expect(result.reason).toBe('edge_worker_not_configured');
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
