import type { SupabaseClient } from '@supabase/supabase-js';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { reindexCustomerEmailOnQuizEdge } from './quiz-edge-customer-email-reindex';
import { hashNormalizedQuizEmail } from './quiz-player-pass';

const mocks = vi.hoisted(() => ({
  getQuizEdgeWorkerUrl: vi.fn(),
  getQuizInternalCoordinatorSecret: vi.fn(),
  syncOriginAdmissionToEdge: vi.fn(),
}));

vi.mock('./quiz-edge-config', () => ({
  getQuizEdgeWorkerUrl: mocks.getQuizEdgeWorkerUrl,
  getQuizInternalCoordinatorSecret: mocks.getQuizInternalCoordinatorSecret,
}));

type QuizPlayerPassModule = typeof import('./quiz-player-pass');

vi.mock('./quiz-player-pass', async (importOriginal) => {
  const actual = await importOriginal<QuizPlayerPassModule>();
  return {
    ...actual,
    syncOriginAdmissionToEdge: mocks.syncOriginAdmissionToEdge,
  };
});

describe('reindexCustomerEmailOnQuizEdge', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.getQuizEdgeWorkerUrl.mockReturnValue(
      'https://quiz-edge.ogabassey.com'
    );
    mocks.getQuizInternalCoordinatorSecret.mockReturnValue('coord-secret');
    mocks.syncOriginAdmissionToEdge.mockResolvedValue({
      ok: true,
      reused: true,
    });
  });

  it('skips when normalized email did not change', async () => {
    const from = vi.fn();
    await reindexCustomerEmailOnQuizEdge({
      supabase: { from } as unknown as SupabaseClient,
      merchantId: 'merch-1',
      customerId: 'cust-1',
      previousEmail: 'A.da+tag@googlemail.com',
      nextEmail: 'ada@gmail.com',
    });
    expect(from).not.toHaveBeenCalled();
    expect(mocks.syncOriginAdmissionToEdge).not.toHaveBeenCalled();
  });

  it('reindexes active live edge_rooms admissions with new and cleared email hashes', async () => {
    const inMock = vi.fn().mockResolvedValue({
      data: [
        {
          id: 'adm-1',
          event_id: '11111111-1111-4111-8111-111111111111',
          user_id: 'user-1',
          device_hash: 'a'.repeat(64),
          quiz_events: { ends_at: '2026-12-10T10:00:00.000Z' },
        },
      ],
      error: null,
    });
    const chain = {
      select: () => chain,
      eq: () => chain,
      in: inMock,
    };
    await reindexCustomerEmailOnQuizEdge({
      supabase: { from: () => chain } as unknown as SupabaseClient,
      merchantId: 'merch-1',
      customerId: 'cust-1',
      previousEmail: 'old@example.com',
      nextEmail: 'new@example.com',
    });

    expect(mocks.syncOriginAdmissionToEdge).toHaveBeenCalledWith(
      expect.objectContaining({
        eventId: '11111111-1111-4111-8111-111111111111',
        customerId: 'cust-1',
        normalizedEmailHash: hashNormalizedQuizEmail('new@example.com'),
        clearEmailHash: hashNormalizedQuizEmail('old@example.com'),
      })
    );
  });
});
