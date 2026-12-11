import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  resetPublishedEdgeEventsForTests,
  syncFinalizedEdgeQuizShards,
} from './quiz-edge-auto-publish';
import { createMockQuizAutoPublishSupabase } from './quiz-edge-auto-publish.test-helpers';
import { computeQuizPublicLeaderboardAlias } from './quiz-edge-auto-publish-mapper';

describe('syncFinalizedEdgeQuizShards privacy & cancellation', () => {
  const originalUrl = process.env.QUIZ_EDGE_WORKER_URL;
  const originalSecret = process.env.QUIZ_INTERNAL_COORDINATOR_SECRET;

  beforeEach(() => {
    process.env.QUIZ_EDGE_WORKER_URL = 'https://quiz-edge.example.com';
    process.env.QUIZ_INTERNAL_COORDINATOR_SECRET = 'secret-123';
    resetPublishedEdgeEventsForTests();
  });

  afterEach(() => {
    process.env.QUIZ_EDGE_WORKER_URL = originalUrl;
    process.env.QUIZ_INTERNAL_COORDINATOR_SECRET = originalSecret;
  });

  it('masks leaderboardUsername to canonical Player-<hash> alias and publishes initial deleted customer IDs', async () => {
    const client = createMockQuizAutoPublishSupabase({
      events: [
        {
          id: 'evt-3',
          merchant_id: 'merch-1',
          mode: 'live',
          status: 'completed',
          ends_at: '2026-12-01T09:15:00.000Z',
          question_count: 10,
        },
      ],
      results: [
        {
          attempt_id: 'att-suppressed',
          customer_id: 'cust-1',
          leaderboard_username: 'SuppressedUser',
          rank: 1,
          score: 10,
          attempt_status: 'scored',
          submitted_at: '2026-12-01T09:05:00.000Z',
          total_time_seconds: 20,
        },
        {
          attempt_id: 'att-deleted',
          customer_id: 'cust-2',
          leaderboard_username: 'DeletedUser',
          rank: 2,
          score: 9,
          attempt_status: 'scored',
          submitted_at: '2026-12-01T09:06:00.000Z',
          total_time_seconds: 25,
        },
        {
          attempt_id: 'att-visible',
          customer_id: 'cust-3',
          leaderboard_username: 'VisibleUser',
          rank: 3,
          score: 8,
          attempt_status: 'scored',
          submitted_at: '2026-12-01T09:07:00.000Z',
          total_time_seconds: 30,
        },
      ],
      customers: [
        { id: 'cust-1', user_id: 'user-1', deleted_at: null },
        {
          id: 'cust-2',
          user_id: 'user-2',
          deleted_at: '2026-12-01T09:10:00.000Z',
        },
        { id: 'cust-3', user_id: 'user-3', deleted_at: null },
      ],
      awards: [],
      suppressions: [{ attempt_id: 'att-suppressed' }],
    });

    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      if (init?.method === 'GET' && url.includes('/sync-cursor')) {
        return new Response(JSON.stringify({ cursor: null }), { status: 200 });
      }
      if (init?.method === 'GET' && url.includes('/materialize-shards')) {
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

    expect(result).toEqual({ eventsPublished: 1, eventsFailed: 0 });
    const postCalls = fetchMock.mock.calls.filter(
      ([url, init]) =>
        String(url).includes('/materialize-shards') &&
        (init as RequestInit | undefined)?.method === 'POST'
    );
    expect(postCalls).toHaveLength(1);
    const body = JSON.parse(String((postCalls[0]?.[1] as RequestInit).body));
    expect(body.publishMetadata).toBe(true);
    expect(body.markComplete).toBe(true);
    expect(body.skipEmptyAttemptShards).toBe(true);
    const expectedAliases = [
      computeQuizPublicLeaderboardAlias('evt-3', 'cust-1'),
      computeQuizPublicLeaderboardAlias('evt-3', 'cust-2'),
      'VisibleUser',
    ];
    expect(
      body.eventMeta.top100.map(
        (entry: { leaderboardUsername: string }) => entry.leaderboardUsername
      )
    ).toEqual(expectedAliases);
    expect(
      body.records.map(
        (rec: { leaderboardUsername: string }) => rec.leaderboardUsername
      )
    ).toEqual(expectedAliases);
    const privacyPosts = fetchMock.mock.calls
      .filter(
        ([url, init]) =>
          String(url).includes('/api/quiz/admin/privacy-state') &&
          (init as RequestInit | undefined)?.method === 'POST'
      )
      .map(([, init]) => JSON.parse(String((init as RequestInit).body)));
    expect(privacyPosts).toContainEqual(
      expect.objectContaining({
        eventId: 'evt-3',
        deletedCustomerIds: ['cust-2'],
      })
    );
  });

  it('pushes post-materialization privacy-state updates for already-materialized events', async () => {
    const client = createMockQuizAutoPublishSupabase({
      events: [
        {
          id: 'evt-4',
          merchant_id: 'merch-1',
          mode: 'live',
          status: 'completed',
          admission_settlement_version: 'v1_pg_admissions',
          ends_at: '2026-12-01T09:15:00.000Z',
          edge_persisted_close_at: '2026-12-01T09:16:00.000Z',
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
      customers: [
        {
          id: 'cust-deleted-later',
          user_id: 'user-9',
          deleted_at: '2026-12-01T09:20:00.000Z',
        },
      ],
      awards: [],
      suppressions: [{ attempt_id: 'att-suppressed-later' }],
    });

    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      if (init?.method === 'GET' && url.includes('/sync-cursor')) {
        return new Response(JSON.stringify({ cursor: null }), { status: 200 });
      }
      if (init?.method === 'GET' && url.includes('/materialize-shards')) {
        return new Response(JSON.stringify({ materialized: true }), {
          status: 200,
        });
      }
      return new Response('{"ok":true}', { status: 200 });
    });

    const result = await syncFinalizedEdgeQuizShards(client, {
      fetchImpl: fetchMock as unknown as typeof fetch,
      nowMs: Date.parse('2026-12-01T09:25:00.000Z'),
    });

    expect(result).toEqual({ eventsPublished: 0, eventsFailed: 0 });
    const privacyBodies = fetchMock.mock.calls
      .filter(
        ([url, init]) =>
          String(url).includes('/api/quiz/admin/privacy-state') &&
          (init as RequestInit | undefined)?.method === 'POST'
      )
      .map(([, init]) => JSON.parse(String((init as RequestInit).body)));
    expect(privacyBodies).toContainEqual(
      expect.objectContaining({
        eventId: 'evt-4',
        retentionExpiresAtMs: Date.parse('2026-12-08T09:15:00.000Z'),
        suppressedAttemptIds: ['att-suppressed-later'],
        deletedCustomerIds: [],
        mode: 'append',
      })
    );
    expect(privacyBodies).toContainEqual(
      expect.objectContaining({
        eventId: 'evt-4',
        suppressedAttemptIds: [],
        deletedCustomerIds: ['cust-deleted-later'],
        mode: 'append',
      })
    );
  });

  it('propagates post-publication cancellation to already-materialized events and skips unmaterialized cancelled events', async () => {
    const client = createMockQuizAutoPublishSupabase({
      events: [
        {
          id: 'evt-cancelled-published',
          merchant_id: 'merch-1',
          mode: 'live',
          status: 'cancelled',
          ends_at: '2026-12-01T09:15:00.000Z',
          updated_at: '2026-12-01T09:20:00.000Z',
          question_count: 10,
        },
        {
          id: 'evt-cancelled-never-published',
          merchant_id: 'merch-1',
          mode: 'live',
          status: 'cancelled',
          ends_at: '2026-12-01T09:15:00.000Z',
          updated_at: '2026-12-01T09:21:00.000Z',
          question_count: 10,
        },
      ],
      results: [],
      customers: [],
      awards: [],
    });

    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      if (init?.method === 'GET' && url.includes('/sync-cursor')) {
        return new Response(JSON.stringify({ cursor: null }), { status: 200 });
      }
      if (init?.method === 'GET' && url.includes('/materialize-shards')) {
        const isPublished = url.includes('evt-cancelled-published');
        return new Response(JSON.stringify({ materialized: isPublished }), {
          status: 200,
        });
      }
      return new Response('{"ok":true}', { status: 200 });
    });

    const result = await syncFinalizedEdgeQuizShards(client, {
      fetchImpl: fetchMock as unknown as typeof fetch,
      nowMs: Date.parse('2026-12-01T09:25:00.000Z'),
    });

    expect(result).toEqual({ eventsPublished: 0, eventsFailed: 0 });
    const privacyBodies = fetchMock.mock.calls
      .filter(
        ([url, init]) =>
          String(url).includes('/api/quiz/admin/privacy-state') &&
          (init as RequestInit | undefined)?.method === 'POST'
      )
      .map(([, init]) => JSON.parse(String((init as RequestInit).body)));
    expect(privacyBodies).toContainEqual(
      expect.objectContaining({
        eventId: 'evt-cancelled-published',
        publishedStatus: 'cancelled',
      })
    );
    expect(
      privacyBodies.some((b) => b.eventId === 'evt-cancelled-never-published')
    ).toBe(false);
  });
});
