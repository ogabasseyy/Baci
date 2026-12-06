import type { SupabaseClient } from '@supabase/supabase-js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Database } from '@/types/supabase';
import { syncMerchantQuizEventsSnapshotToEdge } from './quiz-edge-events-snapshot';

describe('quiz event schedule synchronization', () => {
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

  it.each([
    'edge_rooms',
    'postgres',
  ])('projects %s live events and flags active test events', async (backendMode) => {
    const fetchMock = vi.fn<typeof fetch>(
      async () => new Response('{"ok":true}', { status: 200 })
    );
    const mockClient = {
      from(table: string) {
        if (table === 'merchants') {
          const chain = {
            select: () => chain,
            eq: () => chain,
            maybeSingle: async () => ({
              data: { slug: 'ogabassey' },
              error: null,
            }),
          };
          return chain;
        }
        if (table === 'quiz_events') {
          const chain = {
            select: () => chain,
            eq: () => chain,
            in: () => chain,
            order: () => chain,
            limit: async () => ({
              data: [
                {
                  id: 'evt-live',
                  title: 'Friday Live Quiz',
                  mode: 'live',
                  status: 'scheduled',
                  backend_mode: backendMode,
                  compliance_verified: true,
                  regulatory_basis: 'free_skill_competition',
                  regulatory_jurisdiction: 'NG-LA',
                  regulatory_evidence_ref: 'REF-2026-001',
                  starts_at: '2026-12-01T10:00:00.000Z',
                  ends_at: '2026-12-01T10:04:00.000Z',
                  live_window_seconds: 240,
                  max_attempts: 1,
                  maximum_play_seconds: 150,
                  question_count: 10,
                  results_published_at: null,
                  rules_version: 'v2',
                  time_per_question_seconds: 15,
                  time_zone: 'Africa/Lagos',
                  settings: {
                    prize_name: 'iPhone 17',
                    prize_product_id: '11111111-1111-4111-8111-111111111111',
                    prize_product_name: 'iPhone 17',
                    prize_product_condition: 'new',
                    prize_product_image_url: 'https://cdn.example.com/p.png',
                    prize_variant_id: null,
                  },
                },
                {
                  id: 'evt-unverified',
                  title: 'Unverified Live Quiz',
                  mode: 'live',
                  status: 'scheduled',
                  backend_mode: 'edge_rooms',
                  compliance_verified: false,
                  regulatory_basis: 'free_skill_competition',
                  regulatory_jurisdiction: 'NG-LA',
                  regulatory_evidence_ref: 'REF-2026-002',
                  starts_at: '2026-12-01T10:00:00.000Z',
                  ends_at: '2026-12-01T10:04:00.000Z',
                  live_window_seconds: 240,
                  max_attempts: 1,
                  maximum_play_seconds: 150,
                  question_count: 10,
                  results_published_at: null,
                  rules_version: 'v2',
                  time_per_question_seconds: 15,
                  time_zone: 'Africa/Lagos',
                  settings: {
                    prize_name: 'iPhone 17',
                    prize_product_id: '11111111-1111-4111-8111-111111111111',
                    prize_product_name: 'iPhone 17',
                    prize_product_condition: 'new',
                    prize_product_image_url: 'https://cdn.example.com/p.png',
                    prize_variant_id: null,
                  },
                },
                {
                  id: 'evt-test',
                  title: 'Internal Test',
                  mode: 'test',
                  status: 'active',
                  starts_at: '2026-12-01T09:00:00.000Z',
                  ends_at: '2026-12-01T09:30:00.000Z',
                  live_window_seconds: 1800,
                  max_attempts: 5,
                  maximum_play_seconds: 150,
                  question_count: 10,
                  results_published_at: null,
                  rules_version: 'v2',
                  time_per_question_seconds: 15,
                  time_zone: 'Africa/Lagos',
                  settings: {},
                },
              ],
              error: null,
            }),
          };
          return chain;
        }
        throw new Error(`Unexpected table ${table}`);
      },
    } as unknown as SupabaseClient<Database>;

    const result = await syncMerchantQuizEventsSnapshotToEdge(
      mockClient,
      'merchant-1',
      {
        fetchImpl: fetchMock as unknown as typeof fetch,
        nowMs: Date.parse('2026-12-01T09:50:00.000Z'),
      }
    );

    expect(result).toEqual({ pushed: true });
    const body = JSON.parse(
      String((fetchMock.mock.calls[0]?.[1] as RequestInit).body)
    );
    expect(body.merchantSlug).toBe('ogabassey');
    expect(body.hasActiveTestEvents).toBe(true);
    expect(body.events).toHaveLength(1);
    expect(body.events[0]).toMatchObject({ id: 'evt-live', backendMode });
  });

  it('refreshes privacy even when reusing a confirmed merchant snapshot', async () => {
    const privacy = await import('./quiz-edge-privacy-refresh');
    const refresh = vi
      .spyOn(privacy, 'refreshMaterializedEventPrivacy')
      .mockResolvedValue(true);
    try {
      const rows = ['one', 'two'].map((id) => ({
        id,
        merchant_id: id,
        status: 'active',
        updated_at: '2026-12-01T09:15:00Z',
        ends_at: '2026-12-01T10:00:00Z',
      }));
      const query = (data: unknown) => {
        const q = {
          abortSignal: () => q,
          eq: () => q,
          in: () => q,
          gte: () => q,
          order: () => q,
          or: () => q,
          limit: async () => ({ data, error: null }),
          maybeSingle: async () => ({ data, error: null }),
        };
        return q;
      };
      const client = {
        from: (table: string) => ({
          select: (columns: string) =>
            query(
              table === 'merchants'
                ? { slug: 'store' }
                : columns.startsWith('id, merchant_id')
                  ? rows
                  : []
            ),
        }),
      } as unknown as SupabaseClient<Database>;
      let attempts = 0;
      const fetchImpl = vi.fn<typeof fetch>(async (input, init) => {
        if (!String(input).includes('/events-snapshot')) {
          return Response.json({ cursor: null });
        }
        const body = JSON.parse(String(init?.body));
        if (body.merchantId === 'one') {
          attempts += 1;
          if (attempts === 1) {
            return Response.json(
              { code: 'QUIZ_SNAPSHOT_MIRROR_FAILED' },
              { status: 503 }
            );
          }
          if (attempts === 2) {
            return Response.json({
              applied: false,
              sourceUpdatedAtMs: body.sourceUpdatedAtMs + 1,
            });
          }
        }
        return Response.json({
          applied: true,
          sourceUpdatedAtMs: body.sourceUpdatedAtMs,
        });
      });
      const { syncActiveEdgeQuizEventSnapshots } = await import(
        './quiz-edge-events-snapshot'
      );
      const snapshotCache = new Map();
      const now = Date.parse('2026-12-01T09:50:00Z');
      const pending: (true | undefined)[] = [];
      for (const offset of [0, 1_000, 2_000, 31_000]) {
        const result = await syncActiveEdgeQuizEventSnapshots(client, {
          fetchImpl,
          snapshotCache,
          nowMs: now + offset,
        });
        pending.push(result.pending);
      }
      expect(pending).toEqual([true, true, undefined, undefined]);
      expect(attempts).toBe(3);
      expect(refresh.mock.calls.map(([args]) => args.eventId)).toEqual(
        Array.from({ length: 4 }, () => ['one', 'two']).flat()
      );
    } finally {
      refresh.mockRestore();
    }
  });

  it('cursors active snapshot sweeps by updated_at and id so newly transitioned events are not skipped', async () => {
    const calls: string[] = [];
    const sweepBuilder = {
      eq(col: string, val: unknown) {
        calls.push(`eq:${col}=${String(val)}`);
        return sweepBuilder;
      },
      in(col: string, vals: readonly unknown[]) {
        calls.push(`in:${col}=${vals.join(',')}`);
        return sweepBuilder;
      },
      gte(col: string, val: unknown) {
        calls.push(`gte:${col}=${String(val)}`);
        return sweepBuilder;
      },
      or(expr: string) {
        calls.push(`or:${expr}`);
        return sweepBuilder;
      },
      order(col: string, opts: { ascending: boolean }) {
        calls.push(`order:${col}:${opts.ascending ? 'asc' : 'desc'}`);
        return sweepBuilder;
      },
      limit: vi.fn(async () => ({ data: [], error: null })),
    };
    const client = {
      from: () => ({ select: () => sweepBuilder }),
    } as unknown as SupabaseClient<Database>;

    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      if (init?.method === 'GET' && url.includes('/sync-cursor')) {
        return new Response(
          JSON.stringify({ cursor: '2026-12-01T09:15:00.000Z|evt-9' }),
          { status: 200 }
        );
      }
      return new Response('{"ok":true}', { status: 200 });
    });

    const { syncActiveEdgeQuizEventSnapshots } = await import(
      './quiz-edge-events-snapshot'
    );
    const resumed = await syncActiveEdgeQuizEventSnapshots(client, {
      fetchImpl: fetchMock as unknown as typeof fetch,
      nowMs: Date.parse('2026-12-01T09:50:00.000Z'),
    });

    expect(resumed.pending).toBeUndefined();
    expect(calls).toContain('order:updated_at:asc');
    expect(calls).toContain('order:id:asc');
    expect(calls).toContain(
      'or:updated_at.gt.2026-12-01T09:15:00.000Z,and(updated_at.eq.2026-12-01T09:15:00.000Z,id.gt.evt-9)'
    );
  });
});
