import type { SupabaseClient } from '@supabase/supabase-js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Database } from '@/types/supabase';
import { publishMerchantQuizEventsSnapshot } from './publish-merchant-quiz-events-snapshot';

const warn = vi.hoisted(() => vi.fn());
vi.mock('@/lib/logger', () => ({ logger: { warn } }));

describe('merchant quiz schedule publication', () => {
  beforeEach(() => {
    warn.mockClear();
    vi.stubEnv('QUIZ_EDGE_WORKER_URL', 'https://quiz-edge.example.workers.dev');
    vi.stubEnv('QUIZ_INTERNAL_COORDINATOR_SECRET', 'coord-secret-123');
  });

  afterEach(() => vi.unstubAllEnvs());

  it('uses a narrow merchant RPC for the private test marker without reading protected event columns', async () => {
    const fetchMock = vi.fn<typeof fetch>(
      async () => new Response('{"ok":true}', { status: 200 })
    );
    const liveEvent = {
      backendMode: 'edge_rooms',
      contractVersion: 2,
      endsAt: '2026-12-01T10:02:00.000Z',
      id: 'public-live',
      liveWindowSeconds: 120,
      maxAttempts: 1,
      maximumPlaySeconds: 10,
      mode: 'live',
      prizeName: 'Device',
      prizeProduct: {
        condition: 'new',
        id: '11111111-1111-4111-8111-111111111111',
        imageUrl: null,
        name: 'Device',
        variantId: null,
      },
      questionCount: 1,
      resultsPublishedAt: null,
      rulesVersion: 'live-v1',
      startsAt: '2026-12-01T10:00:00.000Z',
      status: 'scheduled',
      timePerQuestionSeconds: 10,
      timeZone: 'Africa/Lagos',
      title: 'Public Live',
    };
    const rpc = vi.fn().mockResolvedValue({
      data: {
        merchantSlug: 'ogabassey',
        hasActiveTestEvents: true,
        events: [
          liveEvent,
          { ...liveEvent, mode: 'test', id: 'private-test' },
          { ...liveEvent, privateSetting: 'protected', id: 'malformed' },
        ],
      },
      error: null,
    });
    const client = { rpc } as unknown as SupabaseClient<Database>;
    const nowMs = Date.parse('2026-12-01T09:50:00.000Z');
    expect(
      await publishMerchantQuizEventsSnapshot(client, 'merchant-1', {
        fetchImpl: fetchMock,
        nowMs,
      })
    ).toEqual({ pushed: true });
    expect(rpc).toHaveBeenCalledWith('get_merchant_quiz_edge_schedule_v2', {
      p_merchant_id: 'merchant-1',
    });
    expect(JSON.parse(String(fetchMock.mock.calls[0]?.[1]?.body))).toEqual({
      merchantId: 'merchant-1',
      merchantSlug: 'ogabassey',
      hasActiveTestEvents: true,
      sourceUpdatedAtMs: nowMs,
      events: [liveEvent],
    });
  });
  it.each([
    {
      events: [{ id: 'private-row-id', privateSetting: 'secret' }],
      rejectedRows: 1,
    },
    { events: [], rejectedRows: 0 },
  ])('clears a snapshot with $rejectedRows rejected rows and logs only the count', async ({
    events,
    rejectedRows,
  }) => {
    const fetchMock = vi.fn<typeof fetch>(
      async () => new Response('{"ok":true}', { status: 200 })
    );
    const rpc = vi.fn().mockResolvedValue({
      data: { merchantSlug: 'ogabassey', hasActiveTestEvents: false, events },
      error: null,
    });
    const client = { rpc } as unknown as SupabaseClient<Database>;

    await expect(
      publishMerchantQuizEventsSnapshot(client, 'merchant-1', {
        fetchImpl: fetchMock,
      })
    ).resolves.toEqual({ pushed: true });
    expect(
      JSON.parse(String(fetchMock.mock.calls[0]?.[1]?.body))
    ).toMatchObject({ events: [] });
    if (rejectedRows) {
      expect(warn).toHaveBeenCalledExactlyOnceWith({
        message: 'Quiz events omitted from the merchant edge snapshot',
        event: 'quiz_edge_events_snapshot_rejected_rows',
        rejectedRows,
      });
    } else {
      expect(warn).not.toHaveBeenCalled();
    }
  });

  it.each([
    {
      data: null,
      error: { message: 'private query detail' },
      reason: 'snapshot_query_failed',
    },
    { data: { events: [] }, error: null, reason: 'invalid_snapshot' },
  ])('does not write when the projection returns $reason', async ({
    data,
    error,
    reason,
  }) => {
    const rpc = vi.fn().mockResolvedValue({ data, error });
    const client = { rpc } as unknown as SupabaseClient<Database>;
    const fetchMock = vi.fn<typeof fetch>();

    await expect(
      publishMerchantQuizEventsSnapshot(client, 'merchant-1', {
        fetchImpl: fetchMock,
      })
    ).resolves.toEqual({ pushed: false, reason });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('skips the query if edge publishing is not configured', async () => {
    vi.stubEnv('QUIZ_EDGE_WORKER_URL', '');
    const rpc = vi.fn();
    const client = { rpc } as unknown as SupabaseClient<Database>;

    await expect(
      publishMerchantQuizEventsSnapshot(client, 'merchant-1')
    ).resolves.toEqual({ pushed: false, reason: 'edge_worker_not_configured' });
    expect(rpc).not.toHaveBeenCalled();
  });
});
