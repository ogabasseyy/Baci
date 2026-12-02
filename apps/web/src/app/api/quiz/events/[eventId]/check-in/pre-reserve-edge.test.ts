import { beforeEach, describe, expect, it, vi } from 'vitest';
import { syncOriginAdmissionToEdge } from '@/lib/quiz/quiz-player-pass';
import { preReserveOriginEdgeAdmission } from './pre-reserve-edge';

const mocks = vi.hoisted(() => ({
  getQuizInternalCoordinatorSecret: vi.fn(),
  syncOriginAdmissionToEdge: vi.fn(),
}));

vi.mock('@/lib/quiz/quiz-edge-config', () => ({
  getQuizInternalCoordinatorSecret: mocks.getQuizInternalCoordinatorSecret,
}));

type QuizPlayerPassModule = typeof import('@/lib/quiz/quiz-player-pass');

vi.mock('@/lib/quiz/quiz-player-pass', async (importOriginal) => {
  const actual = await importOriginal<QuizPlayerPassModule>();
  return {
    ...actual,
    syncOriginAdmissionToEdge: mocks.syncOriginAdmissionToEdge,
  };
});

const EVENT_ID = '11111111-1111-4111-8111-111111111111';
const USER_ID = '22222222-2222-4222-8222-222222222222';
const CUSTOMER_ID = '33333333-3333-4333-8333-333333333333';
const MERCHANT_ID = '44444444-4444-4444-8444-444444444444';
const REQ_ID = '66666666-6666-4666-8666-666666666666';
const DEVICE_HASH = 'a'.repeat(64);

describe('preReserveOriginEdgeAdmission', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.getQuizInternalCoordinatorSecret.mockReturnValue('coord-secret');
  });

  it('sends provisional: true to edge sync and rejects before RPC on conflict', async () => {
    mocks.syncOriginAdmissionToEdge.mockResolvedValueOnce({
      ok: false,
      status: 409,
      code: 'QUIZ_DEVICE_LIMIT_REACHED',
      error: 'Device already registered on edge',
    });

    const supabase = {
      rpc: vi.fn().mockResolvedValue({
        data: { found: true, merchant_id: MERCHANT_ID, mode: 'live' },
        error: null,
      }),
      from: vi.fn().mockReturnValue({
        select: () => ({
          eq: () => ({
            eq: () => ({
              maybeSingle: async () => ({
                data: { id: CUSTOMER_ID, email: 'runner@example.com' },
                error: null,
              }),
            }),
          }),
        }),
      }),
    };

    const result = await preReserveOriginEdgeAdmission({
      supabase,
      edgeBaseUrl: 'https://quiz-edge.ogabassey.com',
      eventId: EVENT_ID,
      userId: USER_ID,
      deviceHash: DEVICE_HASH,
      checkInRequestId: REQ_ID,
    });

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.response.status).toBe(409);
      expect(await result.response.json()).toMatchObject({
        code: 'QUIZ_DEVICE_LIMIT_REACHED',
      });
    }
    expect(mocks.syncOriginAdmissionToEdge).toHaveBeenCalledWith(
      expect.objectContaining({ provisional: true, customerId: CUSTOMER_ID })
    );
  });

  it('skips edge pre-reservation for test events', async () => {
    const supabase = {
      rpc: vi.fn().mockResolvedValue({
        data: { found: true, merchant_id: MERCHANT_ID, mode: 'test' },
        error: null,
      }),
    };
    const result = await preReserveOriginEdgeAdmission({
      supabase,
      edgeBaseUrl: 'https://quiz-edge.ogabassey.com',
      eventId: EVENT_ID,
      userId: USER_ID,
      deviceHash: DEVICE_HASH,
      checkInRequestId: REQ_ID,
    });
    expect(result).toEqual({ ok: true, reserved: null });
    expect(mocks.syncOriginAdmissionToEdge).not.toHaveBeenCalled();
  });

  it('fails closed when syncOriginAdmissionToEdge receives malformed 200 JSON', async () => {
    const actual = await vi.importActual<QuizPlayerPassModule>(
      '@/lib/quiz/quiz-player-pass'
    );
    const res = await actual.syncOriginAdmissionToEdge({
      edgeBaseUrl: 'https://quiz-edge.ogabassey.com',
      coordinatorSecret: 'coord-secret',
      eventId: EVENT_ID,
      merchantId: MERCHANT_ID,
      customerId: CUSTOMER_ID,
      userId: USER_ID,
      deviceHash: DEVICE_HASH,
      checkInRequestId: REQ_ID,
      fetchImpl: async () => new Response('not-json', { status: 200 }),
    });
    expect(res).toMatchObject({
      ok: false,
      status: 502,
      code: 'QUIZ_ADMISSION_SYNC_INVALID_RESPONSE',
    });
    expect(syncOriginAdmissionToEdge).toBeDefined();
  });
});
