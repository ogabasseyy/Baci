import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createQuizResultClaimToken } from '@/lib/quiz/quiz-result-claim';
import { readQuizManifestAttempt } from '@/lib/quiz/read-quiz-manifest-attempt';
import { GET } from './route';

import {
  ATTEMPT_ID,
  AVAILABLE_AT,
  authenticated,
  context,
  EVENT_ID,
  request,
  resetResultRouteTest,
  USER_ID,
} from './route.test-support';

vi.mock('@/lib/quiz/read-quiz-manifest-attempt', () => ({
  readQuizManifestAttempt: vi.fn(),
}));

vi.mock('@/app/api/quiz/_shared/route-auth', async () => {
  const actual = await vi.importActual<
    typeof import('@/app/api/quiz/_shared/route-auth')
  >('@/app/api/quiz/_shared/route-auth');
  return { ...actual, requireQuizUser: vi.fn() };
});
vi.mock('@/lib/quiz/quiz-result-claim', () => ({
  createQuizResultClaimToken: vi.fn(),
}));
beforeEach(resetResultRouteTest);

describe('v2 quiz result recovery', () => {
  it('recovers an authenticated nonwinner result when no canonical attempt exists', async () => {
    authenticated({
      data: {
        attemptId: ATTEMPT_ID,
        availability: 'unavailable',
        reason: 'not_found',
      },
      error: null,
    });
    const result = {
      attemptId: ATTEMPT_ID,
      availability: 'final',
      availableAt: AVAILABLE_AT,
      rank: 7,
      score: 4,
      totalQuestions: 5,
    };
    vi.mocked(readQuizManifestAttempt).mockResolvedValue(result);
    const response = await GET(request(), context());
    expect(await response.json()).toEqual(result);
    expect(readQuizManifestAttempt).toHaveBeenCalledWith({
      kind: 'result',
      attemptId: ATTEMPT_ID,
      userId: USER_ID,
    });
    expect(createQuizResultClaimToken).not.toHaveBeenCalled();
  });

  it.each([
    ['transport failure', null, 503, false],
    ['invalid terminal response', { availability: 'invalid' }, 503, false],
    ['after commit', { availability: 'unavailable' }, 200, false],
    [
      'commit race with owned attempt',
      {
        availability: 'pending_results',
        attemptId: ATTEMPT_ID,
        submittedAt: AVAILABLE_AT,
      },
      200,
      true,
    ],
  ])('classifies a missing result page with %s within authorized event scope', async (_label, active, status, pending) => {
    const eventId = EVENT_ID;
    const scope = { customerId: USER_ID, merchantId: eventId };
    const missing = {
      attemptId: ATTEMPT_ID,
      availability: 'unavailable',
      reason: 'not_found',
    };
    const rpc = authenticated(
      { data: missing, error: null },
      { data: scope, error: null }
    );
    vi.mocked(readQuizManifestAttempt)
      .mockResolvedValueOnce(missing)
      .mockResolvedValueOnce(
        active && {
          ...active,
          eventEndsAt: AVAILABLE_AT,
          serverNow: AVAILABLE_AT,
        }
      );
    const response = await GET(request(eventId), context());
    expect(rpc).toHaveBeenCalledWith(
      'get_quiz_manifest_result_recovery_scope_v2',
      { p_event_id: eventId }
    );
    expect(readQuizManifestAttempt).toHaveBeenNthCalledWith(1, {
      kind: 'result-scoped',
      attemptId: ATTEMPT_ID,
      eventId,
      userId: USER_ID,
    });
    expect(readQuizManifestAttempt).toHaveBeenLastCalledWith({
      kind: 'active',
      ...scope,
      eventId,
      userId: USER_ID,
    });
    expect(response.status).toBe(status);
    expect(response.headers.get('cache-control')).toBe('private, no-store');
    if (status === 503) {
      expect(response.headers.get('retry-after')).toBe('5');
      expect(await response.json()).toEqual({
        code: 'QUIZ_MANIFEST_RESULT_RETRY',
        error: 'Quiz result recovery is temporarily unavailable',
      });
      return;
    }
    expect(await response.json()).toEqual(
      pending
        ? { attemptId: ATTEMPT_ID, availability: 'pending', availableAt: null }
        : missing
    );
  });

  it.each([
    'event_cancelled',
    'not_found',
  ] as const)('returns %s for an event-scoped cancelled result lookup', async (reason) => {
    const missing = {
      attemptId: ATTEMPT_ID,
      availability: 'unavailable',
      reason: 'not_found',
    };
    const cancelledRoomId = `${EVENT_ID}:room-0000`;
    authenticated(
      { data: missing, error: null },
      {
        data: { customerId: USER_ID, merchantId: EVENT_ID, cancelledRoomId },
        error: null,
      }
    );
    vi.mocked(readQuizManifestAttempt)
      .mockResolvedValueOnce(missing)
      .mockResolvedValueOnce({ ...missing, reason });

    const response = await GET(request(EVENT_ID), context());

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ ...missing, reason });
    expect(readQuizManifestAttempt).toHaveBeenLastCalledWith({
      kind: 'cancelled-result',
      eventId: EVENT_ID,
      roomId: cancelledRoomId,
      merchantId: EVENT_ID,
      customerId: USER_ID,
      userId: USER_ID,
      attemptId: ATTEMPT_ID,
    });
    expect(createQuizResultClaimToken).not.toHaveBeenCalled();
  });

  it('uses the event-scoped result projection before signing an award', async () => {
    const missing = {
      attemptId: ATTEMPT_ID,
      availability: 'unavailable',
      reason: 'not_found',
    };
    const rpc = authenticated({ data: missing, error: null });
    vi.mocked(readQuizManifestAttempt).mockResolvedValue(missing);

    const response = await GET(request(EVENT_ID), context());

    expect(rpc).toHaveBeenCalledWith('get_quiz_attempt_result_v2', {
      p_attempt_id: ATTEMPT_ID,
      p_event_id: EVENT_ID,
    });
    expect(await response.json()).toEqual(missing);
    expect(createQuizResultClaimToken).not.toHaveBeenCalled();
    expect(rpc).not.toHaveBeenCalledWith(
      'get_quiz_attempt_prize_claim_v2',
      expect.anything()
    );
  });

  it('rejects malformed event scope before looking up the result', async () => {
    const rpc = authenticated({ data: null, error: null });
    expect((await GET(request('bad'), context())).status).toBe(400);
    expect(rpc).not.toHaveBeenCalled();
  });
});
