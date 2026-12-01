import type { SupabaseClient } from '@supabase/supabase-js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Database } from '@/types/supabase';
import {
  resetPublishedEdgeEventsForTests,
  syncFinalizedEdgeQuizShards,
} from './quiz-edge-auto-publish';

function createMockSupabase(options: {
  events: Record<string, unknown>[];
  attempts: Record<string, unknown>[];
  awards: Record<string, unknown>[];
}) {
  return {
    from(table: string) {
      if (table === 'quiz_events') {
        const chain = {
          select: () => chain,
          eq: () => chain,
          gte: () => chain,
          order: () => chain,
          limit: async () => ({ data: options.events, error: null }),
        };
        return chain;
      }
      if (table === 'quiz_attempts') {
        const chain = {
          select: () => chain,
          eq: () => chain,
          not: () => chain,
          order: async () => ({ data: options.attempts, error: null }),
        };
        return chain;
      }
      if (table === 'quiz_prize_awards') {
        const chain = {
          select: () => chain,
          eq: async () => ({ data: options.awards, error: null }),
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

  it('publishes finalized edge_rooms events once and flags award winners', async () => {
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
      attempts: [
        {
          id: 'att-1',
          customer_id: 'cust-1',
          user_id: 'user-1',
          leaderboard_username: 'Ada',
          final_rank: 1,
          score: 10,
          status: 'scored',
          submitted_at: '2026-12-01T09:05:00.000Z',
          total_time_seconds: 22.5,
        },
        {
          id: 'att-2',
          customer_id: 'cust-2',
          user_id: 'user-2',
          leaderboard_username: 'Bola',
          final_rank: 2,
          score: 9,
          status: 'scored',
          submitted_at: '2026-12-01T09:06:00.000Z',
          total_time_seconds: 31,
        },
      ],
      awards: [{ attempt_id: 'att-1' }],
    });

    const fetchMock = vi.fn(
      async () => new Response('{"ok":true}', { status: 200 })
    );

    const first = await syncFinalizedEdgeQuizShards(client, {
      fetchImpl: fetchMock as unknown as typeof fetch,
      nowMs: Date.parse('2026-12-01T09:16:00.000Z'),
    });
    const second = await syncFinalizedEdgeQuizShards(client, {
      fetchImpl: fetchMock as unknown as typeof fetch,
      nowMs: Date.parse('2026-12-01T09:17:00.000Z'),
    });

    expect(first).toEqual({ eventsPublished: 1, eventsFailed: 0 });
    expect(second).toEqual({ eventsPublished: 0, eventsFailed: 0 });
    expect(fetchMock).toHaveBeenCalledTimes(1);

    const body = JSON.parse(
      String((fetchMock.mock.calls[0]?.[1] as RequestInit).body)
    );
    expect(body.records[0].hasAward).toBe(true);
    expect(body.records[1].hasAward).toBe(false);
    expect(body.eventMeta.participantCount).toBe(2);
  });
});
