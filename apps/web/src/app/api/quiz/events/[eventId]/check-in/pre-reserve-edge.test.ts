import { beforeEach, describe, expect, it, vi } from 'vitest';
import { syncOriginAdmissionToEdge } from '@/lib/quiz/quiz-player-pass';
import {
  finalizePostCommitEdgeAdmission,
  handleCheckInRpcError,
  preReserveOriginEdgeAdmission,
  reconcileInvalidProjectionOnEdge,
} from './pre-reserve-edge';

const mocks = vi.hoisted(() => ({
  getQuizInternalCoordinatorSecret: vi.fn(),
  syncOriginAdmissionToEdge: vi.fn(),
  finalizeOriginAdmissionOnEdge: vi.fn(),
  releaseOriginAdmissionOnEdge: vi.fn(),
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
    finalizeOriginAdmissionOnEdge: mocks.finalizeOriginAdmissionOnEdge,
    releaseOriginAdmissionOnEdge: mocks.releaseOriginAdmissionOnEdge,
  };
});

function makeCustomerChain(row: { id: string; email: string } | null) {
  const spies = {
    eq: vi.fn(),
    is: vi.fn(),
    order: vi.fn(),
    limit: vi.fn(),
  };
  const chain = {
    eq: (col: string, val: string) => {
      spies.eq(col, val);
      return chain;
    },
    is: (col: string, val: null) => {
      spies.is(col, val);
      return chain;
    },
    order: (col: string, opts: { ascending: boolean }) => {
      spies.order(col, opts);
      return chain;
    },
    limit: (count: number) => {
      spies.limit(count);
      return chain;
    },
    maybeSingle: async () => ({ data: row, error: null }),
  };
  return { chain, spies };
}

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

    const { chain, spies } = makeCustomerChain({
      id: CUSTOMER_ID,
      email: 'runner@example.com',
    });
    const supabase = {
      rpc: vi.fn().mockResolvedValue({
        data: { found: true, merchant_id: MERCHANT_ID, mode: 'live' },
        error: null,
      }),
      from: vi.fn().mockReturnValue({ select: () => chain }),
    };

    const result = await preReserveOriginEdgeAdmission({
      supabase,
      edgeBaseUrl: 'https://quiz-edge.ogabassey.com',
      eventId: EVENT_ID,
      userId: USER_ID,
      deviceHash: DEVICE_HASH,
      checkInRequestId: REQ_ID,
    });

    expect(spies.is).toHaveBeenCalledWith('deleted_at', null);
    expect(spies.order).toHaveBeenCalledWith('created_at', {
      ascending: false,
    });
    expect(spies.order).toHaveBeenCalledWith('id', { ascending: false });
    expect(spies.limit).toHaveBeenCalledWith(1);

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

  it('resyncs changed post-commit email with provisional: true before finalization', async () => {
    mocks.syncOriginAdmissionToEdge.mockResolvedValueOnce({
      ok: true,
      reused: true,
    });
    mocks.finalizeOriginAdmissionOnEdge.mockResolvedValueOnce(true);
    const { chain } = makeCustomerChain({
      id: CUSTOMER_ID,
      email: 'updated@example.com',
    });
    const res = await finalizePostCommitEdgeAdmission({
      supabase: {
        rpc: vi.fn(),
        from: vi.fn().mockReturnValue({ select: () => chain }),
      },
      reserved: {
        customerId: CUSTOMER_ID,
        merchantId: MERCHANT_ID,
        coordinatorSecret: 'coord-secret',
        edgeCheckInRequestId: REQ_ID,
        reused: false,
      },
      edgeBaseUrl: 'https://quiz-edge.ogabassey.com',
      eventId: EVENT_ID,
      merchantId: MERCHANT_ID,
      userId: USER_ID,
      customerId: CUSTOMER_ID,
      admissionId: '55555555-5555-4555-8555-555555555555',
      deviceHash: DEVICE_HASH,
      checkInRequestId: REQ_ID,
      preReservedEmailHash: 'old-hash',
      retentionExpiresAtMs: 9_999_999,
    });
    expect(res.ok).toBe(true);
    expect(mocks.syncOriginAdmissionToEdge).toHaveBeenCalledWith(
      expect.objectContaining({
        provisional: true,
        checkInRequestId: REQ_ID,
        clearEmailHash: 'old-hash',
      })
    );
  });

  it('releases old reservation and syncs committed customer when active customer row changes', async () => {
    const REPLACEMENT_ID = '99999999-9999-4999-8999-999999999999';
    mocks.releaseOriginAdmissionOnEdge.mockResolvedValueOnce(true);
    mocks.syncOriginAdmissionToEdge.mockResolvedValueOnce({
      ok: true,
      reused: false,
    });
    const { chain } = makeCustomerChain({
      id: REPLACEMENT_ID,
      email: 'same@example.com',
    });
    const res = await finalizePostCommitEdgeAdmission({
      supabase: {
        rpc: vi.fn(),
        from: vi.fn().mockReturnValue({ select: () => chain }),
      },
      reserved: {
        customerId: CUSTOMER_ID,
        merchantId: MERCHANT_ID,
        coordinatorSecret: 'coord-secret',
        edgeCheckInRequestId: REQ_ID,
        reused: false,
      },
      edgeBaseUrl: 'https://quiz-edge.ogabassey.com',
      eventId: EVENT_ID,
      merchantId: MERCHANT_ID,
      userId: USER_ID,
      customerId: REPLACEMENT_ID,
      admissionId: '55555555-5555-4555-8555-555555555555',
      deviceHash: DEVICE_HASH,
      checkInRequestId: REQ_ID,
      retentionExpiresAtMs: 9_999_999,
    });
    expect(res.ok).toBe(true);
    expect(mocks.releaseOriginAdmissionOnEdge).toHaveBeenCalledWith(
      expect.objectContaining({ customerId: CUSTOMER_ID })
    );
    expect(mocks.syncOriginAdmissionToEdge).toHaveBeenCalledWith(
      expect.objectContaining({ customerId: REPLACEMENT_ID })
    );
    expect(mocks.finalizeOriginAdmissionOnEdge).not.toHaveBeenCalled();
  });

  it('derives reconcile retention from list_quiz_events_v2 or retains indefinitely when unavailable', async () => {
    mocks.finalizeOriginAdmissionOnEdge.mockResolvedValue(true);
    const farEndsAt = '2028-06-01T12:00:00.000Z';
    const reserved = {
      customerId: CUSTOMER_ID,
      merchantId: MERCHANT_ID,
      coordinatorSecret: 'coord-secret',
      edgeCheckInRequestId: REQ_ID,
      reused: false,
    };

    await reconcileInvalidProjectionOnEdge({
      supabase: {
        rpc: vi.fn().mockResolvedValue({
          data: { events: [{ id: EVENT_ID, endsAt: farEndsAt }] },
          error: null,
        }),
      },
      reserved,
      edgeBaseUrl: 'https://quiz-edge.ogabassey.com',
      eventId: EVENT_ID,
      checkInRequestId: REQ_ID,
      deviceHash: DEVICE_HASH,
      rawData: { admissionId: 'adm-1' },
    });
    expect(mocks.finalizeOriginAdmissionOnEdge).toHaveBeenLastCalledWith(
      expect.objectContaining({
        retentionExpiresAtMs: Date.parse(farEndsAt) + 7 * 24 * 60 * 60 * 1000,
      })
    );

    await reconcileInvalidProjectionOnEdge({
      supabase: {
        rpc: vi.fn().mockResolvedValue({ data: null, error: { message: 'e' } }),
      },
      reserved,
      edgeBaseUrl: 'https://quiz-edge.ogabassey.com',
      eventId: EVENT_ID,
      checkInRequestId: REQ_ID,
      deviceHash: DEVICE_HASH,
      rawData: { admissionId: 'adm-1' },
    });
    expect(mocks.finalizeOriginAdmissionOnEdge).toHaveBeenLastCalledWith(
      expect.objectContaining({
        retentionExpiresAtMs: Number.MAX_SAFE_INTEGER,
      })
    );
  });

  it('reuses edge-persisted nextCheckInRequestId on 409 cancellation conflict and forwards rootCheckInRequestId on 5xx release', async () => {
    const NEXT_REQ_ID = '77777777-7777-4777-8777-777777777777';
    mocks.syncOriginAdmissionToEdge
      .mockResolvedValueOnce({
        ok: false,
        status: 409,
        code: 'QUIZ_ADMISSION_CONFLICT',
        error: 'Check-in reservation was already cancelled; please retry',
        nextCheckInRequestId: NEXT_REQ_ID,
      })
      .mockResolvedValueOnce({
        ok: false,
        status: 503,
        code: 'QUIZ_ADMISSION_SYNC_UNAVAILABLE',
        error: 'Temporarily unavailable',
      });
    mocks.releaseOriginAdmissionOnEdge.mockResolvedValueOnce(true);

    const { chain } = makeCustomerChain({
      id: CUSTOMER_ID,
      email: 'runner@example.com',
    });
    const supabase = {
      rpc: vi.fn().mockResolvedValue({
        data: { found: true, merchant_id: MERCHANT_ID, mode: 'live' },
        error: null,
      }),
      from: vi.fn().mockReturnValue({ select: () => chain }),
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
    expect(mocks.syncOriginAdmissionToEdge).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({ checkInRequestId: NEXT_REQ_ID })
    );
    expect(mocks.releaseOriginAdmissionOnEdge).toHaveBeenCalledWith(
      expect.objectContaining({
        checkInRequestId: NEXT_REQ_ID,
        rootCheckInRequestId: REQ_ID,
      })
    );
  });

  it('retains provisional reservation on uncertain RPC error when admission exists or lookup fails, and releases when confirmed absent', async () => {
    const reserved = {
      customerId: CUSTOMER_ID,
      merchantId: MERCHANT_ID,
      coordinatorSecret: 'coord-secret',
      edgeCheckInRequestId: REQ_ID,
      reused: false,
    };
    const makeAdmissionsSupabase = (result: {
      data: unknown;
      error: unknown;
    }) => ({
      rpc: vi.fn(),
      from: vi.fn().mockReturnValue({
        select: () => ({
          eq: () => ({
            eq: () => ({
              order: () => ({
                limit: () => ({ maybeSingle: async () => result }),
              }),
              limit: () => ({ maybeSingle: async () => result }),
              maybeSingle: async () => result,
            }),
          }),
        }),
      }),
    });

    // 1. Lost PG response after commit: admission row exists -> do NOT release.
    await handleCheckInRpcError({
      supabase: makeAdmissionsSupabase({ data: { id: 'adm-1' }, error: null }),
      reserved,
      edgeBaseUrl: 'https://quiz-edge.ogabassey.com',
      eventId: EVENT_ID,
      rootCheckInRequestId: REQ_ID,
      deviceHash: DEVICE_HASH,
      error: { message: 'fetch failed' },
    });
    expect(mocks.releaseOriginAdmissionOnEdge).not.toHaveBeenCalled();

    // 2. PG still unreachable during reconciliation -> fail closed, do NOT release.
    await handleCheckInRpcError({
      supabase: makeAdmissionsSupabase({
        data: null,
        error: { message: 'connection reset' },
      }),
      reserved,
      edgeBaseUrl: 'https://quiz-edge.ogabassey.com',
      eventId: EVENT_ID,
      rootCheckInRequestId: REQ_ID,
      deviceHash: DEVICE_HASH,
      error: { message: 'fetch failed' },
    });
    expect(mocks.releaseOriginAdmissionOnEdge).not.toHaveBeenCalled();

    // 3. Post-error lookup confirms no admission row -> safe to release.
    mocks.releaseOriginAdmissionOnEdge.mockResolvedValueOnce(true);
    await handleCheckInRpcError({
      supabase: makeAdmissionsSupabase({ data: null, error: null }),
      reserved,
      edgeBaseUrl: 'https://quiz-edge.ogabassey.com',
      eventId: EVENT_ID,
      rootCheckInRequestId: REQ_ID,
      deviceHash: DEVICE_HASH,
      error: { message: 'fetch failed' },
    });
    expect(mocks.releaseOriginAdmissionOnEdge).toHaveBeenCalledWith(
      expect.objectContaining({
        customerId: CUSTOMER_ID,
        checkInRequestId: REQ_ID,
        rootCheckInRequestId: REQ_ID,
      })
    );
  });
});
