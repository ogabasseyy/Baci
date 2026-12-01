import type { SupabaseClient } from '@supabase/supabase-js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Database } from '@/types/supabase';
import {
  resetPublishedEdgeEventsForTests,
  syncFinalizedEdgeQuizShards,
} from './quiz-edge-auto-publish';
import { computeQuizPublicLeaderboardAlias } from './quiz-edge-auto-publish-mapper';

function createMockSupabase(options: {
  events: Record<string, unknown>[];
  results: Record<string, unknown>[];
  customers: { id: string; user_id: string; deleted_at?: string | null }[];
  awards: Record<string, unknown>[];
  awardsError?: { message: string } | null;
  suppressions?: Record<string, unknown>[];
  suppressionsError?: { message: string } | null;
}) {
  return {
    from(table: string) {
      if (table === 'quiz_events') {
        let gtId: string | null = null;
        const chain = {
          select: () => chain,
          eq: () => chain,
          in: () => chain,
          gt: (_col: string, val: string) => {
            gtId = val;
            return chain;
          },
          gte: () => chain,
          order: () => chain,
          limit: async (count: number) => ({
            data: options.events
              .filter((e) => !gtId || String(e.id) > gtId)
              .slice(0, count),
            error: null,
          }),
        };
        return chain;
      }
      if (table === 'quiz_event_results_v2') {
        const chain = {
          select: () => chain,
          eq: () => chain,
          order: () => chain,
          range: async (from: number, to: number) => ({
            data: options.results.slice(from, to + 1),
            error: null,
            count: options.results.length,
          }),
        };
        return chain;
      }
      if (table === 'customers') {
        let gtId: string | null = null;
        const chain = {
          select: () => chain,
          eq: () => chain,
          not: () => chain,
          order: () => chain,
          gt: (_col: string, val: string) => {
            gtId = val;
            return chain;
          },
          limit: async (count: number) => ({
            data: options.customers
              .filter((c) => Boolean(c.deleted_at) && (!gtId || c.id > gtId))
              .slice(0, count),
            error: null,
          }),
          in: async (_col: string, ids: string[]) => ({
            data: options.customers.filter((c) => ids.includes(c.id)),
            error: null,
          }),
        };
        return chain;
      }
      if (table === 'quiz_awards') {
        const chain = {
          select: () => chain,
          eq: () => chain,
          order: () => chain,
          range: async (from: number, to: number) => ({
            data: options.awardsError
              ? null
              : options.awards.slice(from, to + 1),
            error: options.awardsError ?? null,
          }),
        };
        return chain;
      }
      if (table === 'quiz_leaderboard_identity_suppressions') {
        const chain = {
          select: () => chain,
          eq: () => chain,
          order: () => chain,
          range: async (from: number, to: number) => ({
            data: options.suppressionsError
              ? null
              : (options.suppressions ?? []).slice(from, to + 1),
            error: options.suppressionsError ?? null,
          }),
        };
        return chain;
      }
      throw new Error(`Unexpected table ${table}`);
    },
  } as unknown as SupabaseClient<Database>;
}

describe('syncFinalizedEdgeQuizShards', () => {
  const originalUrl = process.env.QUIZ_EDGE_WORKER_URL;
  const originalSecret = process.env.QUIZ_INTERNAL_COORDINATOR_SECRET;

  beforeEach(() => {
    resetPublishedEdgeEventsForTests();
    process.env.QUIZ_EDGE_WORKER_URL = 'https://quiz-edge.example.workers.dev';
    process.env.QUIZ_INTERNAL_COORDINATOR_SECRET = 'coord-secret-123';
  });

  afterEach(() => {
    process.env.QUIZ_EDGE_WORKER_URL = originalUrl;
    process.env.QUIZ_INTERNAL_COORDINATOR_SECRET = originalSecret;
  });

  it('publishes finalized edge_rooms events from quiz_event_results_v2, flags winners, and honors persisted edge status', async () => {
    const client = createMockSupabase({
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
    const client = createMockSupabase({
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

    expect(result).toEqual({ eventsPublished: 0, eventsFailed: 1 });
    const postCalls = fetchMock.mock.calls.filter(
      ([, init]) => (init as RequestInit | undefined)?.method === 'POST'
    );
    expect(postCalls).toHaveLength(0);
  });

  it('masks leaderboardUsername to canonical Player-<hash> alias for suppressed attempts and deleted customers', async () => {
    const client = createMockSupabase({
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

    expect(result).toEqual({ eventsPublished: 1, eventsFailed: 0 });
    const postCalls = fetchMock.mock.calls.filter(
      ([url, init]) =>
        String(url).includes('/materialize-shards') &&
        (init as RequestInit | undefined)?.method === 'POST'
    );
    expect(postCalls).toHaveLength(2);
    const body = JSON.parse(String((postCalls[0]?.[1] as RequestInit).body));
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
    const client = createMockSupabase({
      events: [
        {
          id: 'evt-4',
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
    const client = createMockSupabase({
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
