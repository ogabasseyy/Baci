import type { SupabaseClient } from '@supabase/supabase-js';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { reindexCustomerEmailOnQuizEdge } from './quiz-edge-customer-email-reindex';
import { hashNormalizedQuizEmail } from './quiz-player-pass';

const mocks = vi.hoisted(() => ({
  getQuizEdgeWorkerUrl: vi.fn(),
  getQuizInternalCoordinatorSecret: vi.fn(),
}));

vi.mock('./quiz-edge-config', () => ({
  getQuizEdgeWorkerUrl: mocks.getQuizEdgeWorkerUrl,
  getQuizInternalCoordinatorSecret: mocks.getQuizInternalCoordinatorSecret,
}));

describe('reindexCustomerEmailOnQuizEdge', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.getQuizEdgeWorkerUrl.mockReturnValue(
      'https://quiz-edge.ogabassey.com'
    );
    mocks.getQuizInternalCoordinatorSecret.mockReturnValue('coord-secret');
  });

  it('skips when normalized email did not change', async () => {
    const from = vi.fn();
    const fetchImpl = vi.fn();
    await reindexCustomerEmailOnQuizEdge({
      supabase: { from } as unknown as SupabaseClient,
      merchantId: 'merch-1',
      customerId: 'cust-1',
      previousEmail: 'A.da+tag@googlemail.com',
      nextEmail: 'ada@gmail.com',
      fetchImpl: fetchImpl as unknown as typeof fetch,
    });
    expect(from).not.toHaveBeenCalled();
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('posts reindex_email across all scheduled/active live edge_rooms events including edge-only admissions', async () => {
    const inMock = vi.fn().mockResolvedValue({
      data: [
        {
          id: '11111111-1111-4111-8111-111111111111',
          ends_at: '2026-12-10T10:00:00.000Z',
        },
      ],
      error: null,
    });
    const chain = {
      select: () => chain,
      eq: () => chain,
      in: inMock,
    };
    const fetchImpl = vi.fn(
      async () => new Response(JSON.stringify({ ok: true, updated: true }))
    );

    const res = await reindexCustomerEmailOnQuizEdge({
      supabase: { from: () => chain } as unknown as SupabaseClient,
      merchantId: 'merch-1',
      customerId: 'cust-1',
      previousEmail: 'old@example.com',
      nextEmail: 'new@example.com',
      fetchImpl: fetchImpl as unknown as typeof fetch,
    });

    expect(res.ok).toBe(true);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    const [, init] = fetchImpl.mock.calls[0] as [string, RequestInit];
    expect(JSON.parse(String(init.body))).toEqual({
      action: 'reindex_email',
      eventId: '11111111-1111-4111-8111-111111111111',
      customerId: 'cust-1',
      normalizedEmailHash: hashNormalizedQuizEmail('new@example.com'),
      clearEmailHash: hashNormalizedQuizEmail('old@example.com'),
      fenceRevisionId: expect.any(String),
      stageOnly: true,
      retentionExpiresAtMs:
        Date.parse('2026-12-10T10:00:00.000Z') + 7 * 24 * 60 * 60 * 1000,
    });
    await res.commit();
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    expect(
      JSON.parse(
        String((fetchImpl.mock.calls[1] as [string, RequestInit])[1].body)
      )
    ).toMatchObject({
      action: 'reindex_email',
      eventId: '11111111-1111-4111-8111-111111111111',
      commitFenceRevisionId: expect.any(String),
    });
  });

  it('returns ok: false and rolls back earlier events when a later event fails', async () => {
    const chain = {
      select: () => chain,
      eq: () => chain,
      in: vi.fn().mockResolvedValue({
        data: [
          {
            id: '11111111-1111-4111-8111-111111111111',
            ends_at: '2026-12-10T10:00:00.000Z',
          },
          {
            id: '22222222-2222-4222-8222-222222222222',
            ends_at: '2026-12-10T10:00:00.000Z',
          },
        ],
        error: null,
      }),
    };
    const fetchImpl = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ ok: true }), { status: 200 })
      )
      .mockResolvedValueOnce(new Response('boom', { status: 500 }))
      .mockResolvedValue(
        new Response(JSON.stringify({ ok: true }), { status: 200 })
      );
    const res = await reindexCustomerEmailOnQuizEdge({
      supabase: { from: () => chain } as unknown as SupabaseClient,
      merchantId: 'merch-1',
      customerId: 'cust-1',
      previousEmail: 'old@example.com',
      nextEmail: 'new@example.com',
      fetchImpl: fetchImpl as unknown as typeof fetch,
    });
    expect(res.ok).toBe(false);
    // Rolls back BOTH event 1 and uncertain event 2 by revisionId.
    expect(fetchImpl).toHaveBeenCalledTimes(4);
    const rollbackEventIds = [2, 3].map(
      (idx) =>
        JSON.parse(
          String((fetchImpl.mock.calls[idx] as [string, RequestInit])[1].body)
        ).eventId
    );
    expect(rollbackEventIds).toEqual([
      '11111111-1111-4111-8111-111111111111',
      '22222222-2222-4222-8222-222222222222',
    ]);
  });
});
