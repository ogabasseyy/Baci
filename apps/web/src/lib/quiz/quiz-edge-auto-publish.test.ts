import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  resetPublishedEdgeEventsForTests,
  syncFinalizedEdgeQuizShards,
} from './quiz-edge-auto-publish';
import { createMockQuizAutoPublishSupabase } from './quiz-edge-auto-publish.test-helpers';

describe('syncFinalizedEdgeQuizShards', () => {
  const originalUrl = process.env.QUIZ_EDGE_WORKER_URL;
  const originalSecret = process.env.QUIZ_INTERNAL_COORDINATOR_SECRET;

  beforeEach(() => {
    resetPublishedEdgeEventsForTests();
    process.env.QUIZ_EDGE_WORKER_URL = 'https://quiz-edge.example.workers.dev';
    process.env.QUIZ_INTERNAL_COORDINATOR_SECRET = 'coord-secret-123';
  });

  afterEach(() => {
    if (originalUrl === undefined) {
      delete process.env.QUIZ_EDGE_WORKER_URL;
    } else {
      process.env.QUIZ_EDGE_WORKER_URL = originalUrl;
    }
    if (originalSecret === undefined) {
      delete process.env.QUIZ_INTERNAL_COORDINATOR_SECRET;
    } else {
      process.env.QUIZ_INTERNAL_COORDINATOR_SECRET = originalSecret;
    }
  });

  it('publishes finalized edge_rooms events from quiz_event_results_v2, flags winners, and honors persisted edge status', async () => {
    const client = createMockQuizAutoPublishSupabase({
      events: [
        {
          id: 'evt-1',
          merchant_id: 'merch-1',
          mode: 'live',
          status: 'completed',
          ends_at: '2026-12-01T09:15:00.000Z',
          question_count: 10,
        },
      ],
      results: [
        {
          attempt_id: 'att-1',
          customer_id: 'cust-1',
          leaderboard_username: 'Ada',
          rank: 1,
          score: 10,
          attempt_status: 'scored',
          submitted_at: '2026-12-01T09:05:00.000Z',
          total_time_seconds: 22.5,
        },
        {
          attempt_id: 'att-2',
          customer_id: 'cust-2',
          leaderboard_username: 'Bola',
          rank: 2,
          score: 9,
          attempt_status: 'scored',
          submitted_at: '2026-12-01T09:06:00.000Z',
          total_time_seconds: 31,
        },
      ],
      customers: [
        { id: 'cust-1', user_id: 'user-1' },
        { id: 'cust-2', user_id: 'user-2' },
      ],
      awards: [{ attempt_id: 'att-1' }],
    });

    let materialized = false;
    const fetchMock = vi.fn(async (_url: string, init?: RequestInit) => {
      if (init?.method === 'GET') {
        return new Response(JSON.stringify({ materialized }), { status: 200 });
      }
      materialized = true;
      return new Response('{"ok":true}', { status: 200 });
    });

    const first = await syncFinalizedEdgeQuizShards(client, {
      fetchImpl: fetchMock as unknown as typeof fetch,
      nowMs: Date.parse('2026-12-01T09:16:00.000Z'),
    });

    // Simulate a serverless cold start clearing process-local cache:
    resetPublishedEdgeEventsForTests();
    const second = await syncFinalizedEdgeQuizShards(client, {
      fetchImpl: fetchMock as unknown as typeof fetch,
      nowMs: Date.parse('2026-12-01T09:17:00.000Z'),
    });

    expect(first).toEqual({ eventsPublished: 1, eventsFailed: 0 });
    expect(second).toEqual({ eventsPublished: 0, eventsFailed: 0 });

    const postCalls = fetchMock.mock.calls.filter(
      ([url, init]) =>
        String(url).includes('/materialize-shards') &&
        (init as RequestInit | undefined)?.method === 'POST'
    );
    expect(postCalls).toHaveLength(2);

    const stagedBody = JSON.parse(
      String((postCalls[0]?.[1] as RequestInit).body)
    );
    const commitBody = JSON.parse(
      String((postCalls[1]?.[1] as RequestInit).body)
    );
    expect(stagedBody.publishMetadata).toBe(false);
    expect(stagedBody.markComplete).toBe(false);
    expect(stagedBody.records[0].hasAward).toBe(true);
    expect(stagedBody.records[0].userId).toBe('user-1');
    expect(stagedBody.records[1].hasAward).toBe(false);
    expect(commitBody.publishMetadata).toBe(true);
    expect(commitBody.markComplete).toBe(true);
    expect(commitBody.records).toEqual([]);
    expect(commitBody.eventMeta.participantCount).toBe(2);
  });

  it('fails publication instead of publishing false hasAward flags when quiz_awards lookup fails', async () => {
    const client = createMockQuizAutoPublishSupabase({
      events: [
        {
          id: 'evt-2',
          merchant_id: 'merch-1',
          mode: 'live',
          status: 'completed',
          ends_at: '2026-12-01T09:15:00.000Z',
          question_count: 10,
        },
      ],
      results: [
        {
          attempt_id: 'att-suppressed-later',
          customer_id: 'cust-deleted-later',
          leaderboard_username: 'LaterDeleted',
          rank: 1,
          score: 8,
          attempt_status: 'scored',
          submitted_at: '2026-12-01T09:10:00.000Z',
          total_time_seconds: 15,
        },
      ],
      customers: [],
      awards: [],
      awardsError: { message: 'transient db error' },
    });

    const fetchMock = vi.fn(async (_url: string, init?: RequestInit) => {
      if (init?.method === 'GET') {
        return new Response(JSON.stringify({ materialized: false }), {
          status: 200,
        });
      }
      return new Response('{"ok":true}', { status: 200 });
    });

    const result = await syncFinalizedEdgeQuizShards(client, {
      fetchImpl: fetchMock as unknown as typeof fetch,
      nowMs: Date.parse('2026-12-01T09:16:00.000Z'),
    });

    expect(result).toEqual({
      eventsPublished: 0,
      eventsFailed: 1,
      pending: true,
    });
    const postCalls = fetchMock.mock.calls.filter(
      ([, init]) => (init as RequestInit | undefined)?.method === 'POST'
    );
    expect(postCalls).toHaveLength(0);
  });
  it('clears a prior cursor and avoids a redundant write on an empty scan from the start', async () => {
    const client = createMockQuizAutoPublishSupabase({
      events: [],
      results: [],
      customers: [],
      awards: [],
    });
    const fetchImpl = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        Response.json({ cursor: '2026-12-01T09:15:00.000Z|evt-9' })
      )
      .mockResolvedValueOnce(Response.json({ applied: true }))
      .mockResolvedValueOnce(Response.json({ cursor: null }));
    const options = {
      fetchImpl,
      nowMs: Date.parse('2026-12-01T09:17:00.000Z'),
    };

    expect(
      (await syncFinalizedEdgeQuizShards(client, options)).pending
    ).toBeUndefined();
    expect(
      (await syncFinalizedEdgeQuizShards(client, options)).pending
    ).toBeUndefined();
    expect(fetchImpl.mock.calls.map(([, init]) => init?.method)).toEqual([
      'GET',
      'POST',
      'GET',
    ]);
  });
});
