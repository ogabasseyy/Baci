import type { SupabaseClient } from '@supabase/supabase-js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Database } from '@/types/supabase';
import { publishMerchantQuizEventsSnapshot } from './publish-merchant-quiz-events-snapshot';

describe('merchant quiz schedule publication', () => {
  beforeEach(() => {
    vi.stubEnv('QUIZ_EDGE_WORKER_URL', 'https://quiz-edge.example.workers.dev');
    vi.stubEnv('QUIZ_INTERNAL_COORDINATOR_SECRET', 'coord-secret-123');
  });

  afterEach(() => vi.unstubAllEnvs());

  it('uses a narrow merchant RPC for the private test marker without reading protected event columns', async () => {
    const fetchMock = vi.fn<typeof fetch>(
      async () => new Response('{"ok":true}', { status: 200 })
    );
    const rpc = vi.fn().mockResolvedValue({
      data: {
        merchantSlug: 'ogabassey',
        hasActiveTestEvents: true,
        events: [],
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
      events: [],
    });
  });
});
