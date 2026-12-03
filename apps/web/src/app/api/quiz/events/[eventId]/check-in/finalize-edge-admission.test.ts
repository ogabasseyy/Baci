import { beforeEach, describe, expect, it, vi } from 'vitest';
import { finalizePostCommitEdgeAdmission } from './finalize-edge-admission';

const mocks = vi.hoisted(() => ({
  syncOriginAdmissionToEdge: vi.fn(),
  finalizeOriginAdmissionOnEdge: vi.fn(),
}));

type QuizPlayerPassModule = typeof import('@/lib/quiz/quiz-player-pass');

vi.mock('@/lib/quiz/quiz-player-pass', async (importOriginal) => {
  const actual = await importOriginal<QuizPlayerPassModule>();
  return {
    ...actual,
    syncOriginAdmissionToEdge: mocks.syncOriginAdmissionToEdge,
    finalizeOriginAdmissionOnEdge: mocks.finalizeOriginAdmissionOnEdge,
  };
});

const EVENT_ID = '11111111-1111-4111-8111-111111111111';
const USER_ID = '22222222-2222-4222-8222-222222222222';
const CUSTOMER_ID = '33333333-3333-4333-8333-333333333333';
const MERCHANT_ID = '44444444-4444-4444-8444-444444444444';
const REQ_ID = '66666666-6666-4666-8666-666666666666';
const DEVICE_HASH = 'a'.repeat(64);
const OLD_EMAIL_HASH = 'e'.repeat(64);

describe('finalizePostCommitEdgeAdmission email removal', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('clears the pre-reserved email claim when the committed customer row has no email', async () => {
    mocks.syncOriginAdmissionToEdge.mockResolvedValueOnce({
      ok: true,
      reused: true,
    });
    mocks.finalizeOriginAdmissionOnEdge.mockResolvedValueOnce(true);

    const chain = {
      eq: () => chain,
      is: () => chain,
      order: () => chain,
      limit: () => chain,
      maybeSingle: async () => ({
        data: { id: CUSTOMER_ID, email: null },
        error: null,
      }),
    };

    const res = await finalizePostCommitEdgeAdmission({
      supabase: {
        rpc: vi.fn(),
        from: vi.fn().mockReturnValue({ select: () => chain }),
      },
      reserved: {
        customerId: CUSTOMER_ID,
        merchantId: MERCHANT_ID,
        coordinatorSecret: 'coord-secret',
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
      preReservedEmailHash: OLD_EMAIL_HASH,
      retentionExpiresAtMs: 9_999_999,
    });

    expect(res).toEqual({ ok: true, emailHash: undefined });
    expect(mocks.syncOriginAdmissionToEdge).toHaveBeenCalledWith(
      expect.objectContaining({
        provisional: true,
        clearEmailHash: OLD_EMAIL_HASH,
      })
    );
  });

  it('finalizes the committed edge reservation even when post-commit customer reread fails', async () => {
    mocks.finalizeOriginAdmissionOnEdge.mockResolvedValueOnce(true);
    const errChain = {
      eq: () => errChain,
      is: () => errChain,
      order: () => errChain,
      limit: () => errChain,
      maybeSingle: async () => ({
        data: null,
        error: { message: 'transient supabase error' },
      }),
    };

    const res = await finalizePostCommitEdgeAdmission({
      supabase: {
        rpc: vi.fn(),
        from: vi.fn().mockReturnValue({ select: () => errChain }),
      },
      reserved: {
        customerId: CUSTOMER_ID,
        merchantId: MERCHANT_ID,
        coordinatorSecret: 'coord-secret',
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
      preReservedEmailHash: OLD_EMAIL_HASH,
      retentionExpiresAtMs: 9_999_999,
    });

    expect(res.ok).toBe(false);
    expect(mocks.finalizeOriginAdmissionOnEdge).toHaveBeenCalledWith(
      expect.objectContaining({
        customerId: CUSTOMER_ID,
        checkInRequestId: REQ_ID,
        retentionExpiresAtMs: 9_999_999,
      })
    );
  });
});
