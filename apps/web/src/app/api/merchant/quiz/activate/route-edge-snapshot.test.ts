import { QUIZ_TEST_RULES_VERSION } from '@baci/shared/constants';
import type { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mockCheckCsrfProtection = vi.fn();
const mockAuthenticateApiRequest = vi.fn();
const mockGetUserAccess = vi.fn();
const mockHasPermission = vi.fn();
const mockAfter = vi.fn();
const mockSyncMerchantSnapshot = vi.fn();
const mockConfirmAdmission = vi.fn();
const mockLogWarning = vi.hoisted(() => vi.fn());

vi.mock('@/lib/logger', () => ({ logger: { warn: mockLogWarning } }));

vi.mock('@/lib/expire-product-blog-cache', () => ({
  expireProductBlogCache: vi.fn(),
}));
vi.mock('@/lib/schedule-reservation-product-purge', () => ({
  scheduleReservationProductPurge: vi.fn(),
}));

vi.mock('@/lib/quiz/confirm-quiz-admission-launch', () => ({
  confirmQuizAdmissionLaunch: (...args: unknown[]) =>
    mockConfirmAdmission(...args),
}));

vi.mock('next/server', async (importOriginal) => {
  const actual = (await importOriginal()) as Record<string, unknown>;
  return {
    ...actual,
    after: (...args: unknown[]) => mockAfter(...args),
  };
});

vi.mock('@/lib/quiz/publish-merchant-quiz-events-snapshot', () => ({
  publishMerchantQuizEventsSnapshot: (...args: unknown[]) =>
    mockSyncMerchantSnapshot(...args),
}));

vi.mock('@/lib/csrf', () => ({
  checkCsrfProtection: (...args: unknown[]) => mockCheckCsrfProtection(...args),
}));

vi.mock('@/lib/api-auth', () => ({
  authenticateApiRequest: (...args: unknown[]) =>
    mockAuthenticateApiRequest(...args),
  getUserAccess: (...args: unknown[]) => mockGetUserAccess(...args),
  hasPermission: (...args: unknown[]) => mockHasPermission(...args),
}));

const { POST } = await import('./route');

const EVENT_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';

function createActivationRequest(
  overrides: Record<string, unknown> = {}
): NextRequest {
  return new Request('http://localhost/api/merchant/quiz/activate', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      answerKeyReview: { questions: [{ correctOptionId: 'a', position: 1 }] },
      confirmActivation: true,
      eventId: EVENT_ID,
      maxAttempts: 10,
      mode: 'test',
      rulesVersion: QUIZ_TEST_RULES_VERSION,
      timePerQuestionSeconds: 10,
      timeZone: 'Africa/Lagos',
      timing: { kind: 'immediate', liveWindowSeconds: 300 },
      variantsPerQuestion: 1,
      ...overrides,
    }),
  }) as unknown as NextRequest;
}

describe('POST /api/merchant/quiz/activate edge snapshot scheduling', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockCheckCsrfProtection.mockResolvedValue({ valid: true, response: null });
    mockGetUserAccess.mockResolvedValue({
      isOwner: true,
      isStaff: false,
      merchantId: 'merchant-1',
      permissions: {},
      role: 'owner',
    });
    mockHasPermission.mockReturnValue(true);

    const supabase = {
      rpc: vi.fn().mockResolvedValue({ data: true, error: null }),
      from: vi.fn((table: string) => {
        if (table === 'merchants') {
          return {
            select: () => ({
              eq: () => ({
                maybeSingle: vi.fn().mockResolvedValue({
                  data: { business_name: 'OgaBassey', slug: 'ogabassey' },
                  error: null,
                }),
              }),
            }),
          };
        }
        return {
          select: () => ({
            eq: () => ({
              eq: () => ({
                eq: () => ({
                  maybeSingle: vi.fn().mockResolvedValue({
                    data: {
                      settings: {
                        answer_key_reviewed: true,
                        answer_key_reviewed_at: '2026-07-08T12:00:00.000Z',
                      },
                    },
                    error: null,
                  }),
                }),
              }),
            }),
          }),
          update: () => ({
            eq: () => ({
              eq: () => ({
                eq: () => ({
                  select: () => ({
                    maybeSingle: vi.fn().mockResolvedValue({
                      data: {
                        id: EVENT_ID,
                        slug: 'daily-phone-quiz',
                        status: 'active',
                        title: 'Daily Phone Quiz',
                      },
                      error: null,
                    }),
                  }),
                }),
              }),
            }),
          }),
        };
      }),
    };
    mockAuthenticateApiRequest.mockResolvedValue({
      error: null,
      supabase,
      user: { id: 'user-1' },
    });
  });

  it('schedules best-effort edge snapshot sync after successful v2 activation and contains rejections', async () => {
    const scheduled: Array<() => unknown> = [];
    mockAfter.mockImplementation((cb: () => unknown) => {
      scheduled.push(cb);
    });
    mockSyncMerchantSnapshot.mockRejectedValueOnce(new Error('edge timeout'));

    const response = await POST(createActivationRequest());

    expect(response.status).toBe(200);
    expect(mockAfter).toHaveBeenCalledTimes(1);
    await expect(Promise.resolve(scheduled[0]?.())).resolves.toBeUndefined();
    expect(mockSyncMerchantSnapshot).toHaveBeenCalledWith(
      expect.anything(),
      'merchant-1',
      { timeoutMs: 2000 }
    );
  });
  it('logs only a typed reason when the background snapshot push fails', async () => {
    const scheduled: Array<() => unknown> = [];
    mockAfter.mockImplementation((cb: () => unknown) => {
      scheduled.push(cb);
    });
    mockSyncMerchantSnapshot.mockResolvedValueOnce({
      pushed: false,
      reason: 'snapshot_query_failed',
    });

    expect((await POST(createActivationRequest())).status).toBe(200);
    await scheduled[0]?.();
    expect(mockLogWarning).toHaveBeenCalledWith({
      event: 'quiz_edge_events_snapshot_activate_error',
      message: 'Best-effort edge events snapshot sync failed on activation',
      merchantId: 'merchant-1',
      reason: 'snapshot_query_failed',
    });
  });

  it('confirms admission when answer review observes an already committed activation', async () => {
    const event = {
      id: EVENT_ID,
      status: 'active',
      slug: 'quiz',
      title: 'Quiz',
    };
    const builder = {
      eq: vi.fn(() => builder),
      in: vi.fn(() => builder),
      select: vi.fn(() => builder),
      maybeSingle: vi.fn(async () => {
        expect(mockConfirmAdmission).not.toHaveBeenCalled();
        return { data: event, error: null };
      }),
    };
    mockAuthenticateApiRequest.mockResolvedValue({
      error: null,
      supabase: {
        from: vi.fn((table: string) =>
          table === 'merchants'
            ? {
                select: () => ({
                  eq: () => ({
                    maybeSingle: vi.fn().mockResolvedValue({
                      data: { business_name: 'OgaBassey', slug: 'ogabassey' },
                      error: null,
                    }),
                  }),
                }),
              }
            : builder
        ),
        rpc: vi.fn().mockResolvedValue({ data: false, error: null }),
      },
      user: { id: 'user-1' },
    });

    const response = await POST(
      createActivationRequest({
        admissionSettlementVersion: 'v2_edge_manifest',
        backendMode: 'edge_rooms',
        mode: 'live',
        maxAttempts: 1,
        regulatoryCompliance: {
          basis: 'free_skill_competition',
          evidenceReference: 'COUNSEL-2026-08-05',
          jurisdiction: 'NG-LA',
        },
        rulesVersion: 'live-v1',
        timing: { kind: 'immediate', liveWindowSeconds: 60 },
        variantsPerQuestion: 3,
      })
    );

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ event });
    expect(mockConfirmAdmission).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        admissionSettlementVersion: 'v2_edge_manifest',
        eventId: EVENT_ID,
      })
    );
  });
});
