import { jest } from '@jest/globals';
import AsyncStorage from '@react-native-async-storage/async-storage';
import {
  createQuizRecoveryEnvelope,
  initialQuizV2State,
  loadQuizRecoveryEnvelope,
  type QuizV2StoreState,
  saveQuizRecoveryEnvelope,
} from '@/stores/quiz-recovery-envelope';
import { createQuizV2StoreActions } from '@/stores/quiz-v2-store-actions';
import type { FetchImplementation } from '@/types/fetch';
import { recoverActiveQuizAttempt } from './quiz-attempt-recovery';
import { resolveQuizEdgeSessionForAttempt } from './quiz-edge-session';
import { fetchQuizResult } from './quiz-results';

jest.mock('@/lib/supabase', () => ({
  supabase: {
    auth: {
      getSession: jest.fn(async () => ({
        data: {
          session: { access_token: 'owner-token', user: { id: 'user' } },
        },
      })),
      getUser: jest.fn(async () => ({ data: { user: { id: 'user' } } })),
    },
  },
}));

const eventId = '11111111-1111-4111-8111-111111111111';
const baseUrl = 'https://origin.example';
const endsAt = '2026-12-01T09:15:00.000Z';
const reopenedAt = '2026-12-01T09:17:00.000Z';

it.each([
  [true, false],
  [false, false],
  [false, true],
])('restores a terminal result after cold start (cached ticket: %s, cancelled: %s)', async (hasAttemptTicket, cancelled) => {
  const attemptId = hasAttemptTicket
    ? '33333333-3333-4333-8333-333333333333'
    : '44444444-4444-4444-8444-444444444444';
  const mockFetch = jest.fn<FetchImplementation>();
  const originalFetch = global.fetch;
  const clock = jest.spyOn(Date, 'now').mockReturnValue(Date.parse(reopenedAt));
  global.fetch = mockFetch;
  try {
    await AsyncStorage.clear();
    const envelope = createQuizRecoveryEnvelope({
      attemptId,
      currentQuestionId: null,
      eventId,
      generation: 0,
      pendingLockedOptionId: null,
      startRequestId: '44444444-4444-4444-8444-444444444444',
      submittedAt: '2026-12-01T09:14:58.000Z',
      userId: 'user',
    });
    await saveQuizRecoveryEnvelope(envelope);
    const session = JSON.stringify({
      admissionId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
      eventId,
      merchantId: '22222222-2222-4222-8222-222222222222',
      roomId: 'room-0001',
      roomIndex: 1,
      leaderboardUsername: 'Ada',
      maxAttempts: 1,
      startsAt: '2026-12-01T09:00:00.000Z',
      endsAt,
      rulesVersion: 'v2',
      reused: false,
      backendMode: 'edge_rooms',
      edgeBaseUrl: 'https://quiz-edge.example.workers.dev',
      ticket: 'bqt1.expired.signature',
      expectedUserId: 'user',
      requiresWorkerPin: true,
    });
    await AsyncStorage.setItem(
      `@baci/quiz-edge-event:${eventId}:user`,
      session
    );
    if (hasAttemptTicket)
      await AsyncStorage.setItem(
        `@baci/quiz-edge-attempt:${attemptId}`,
        session
      );

    let state: QuizV2StoreState = {
      ...initialQuizV2State,
      status: 'ready',
      attemptIntegrityTier: null,
      selectedEventId: null,
      error: null,
    };
    const actions = createQuizV2StoreActions({
      get: () => state,
      getGeneration: () => 0,
      getMessage: String,
      set: (patch) => {
        state = { ...state, ...patch };
      },
    });
    const recover = (resend: () => never) =>
      actions.recoverEvent(
        'user',
        eventId,
        () =>
          recoverActiveQuizAttempt({
            eventId,
            expectedUserId: 'user',
            backendMode: 'edge_rooms',
            baseUrl,
          }),
        resend,
        envelope
      );
    const resend = jest.fn(() => {
      throw new Error('A terminal attempt must never send gameplay mutations');
    });
    mockFetch
      .mockResolvedValueOnce(new Response('{}', { status: 503 }))
      .mockResolvedValueOnce(
        Response.json({
          availability: cancelled ? 'cancelled' : 'pending_results',
          ...(cancelled ? {} : { attemptId }),
          eventEndsAt: endsAt,
          serverNow: reopenedAt,
        })
      );
    mockFetch.mockResolvedValueOnce(
      Response.json(
        cancelled
          ? {
              attemptId,
              availability: 'unavailable',
              reason: 'event_cancelled',
            }
          : {
              attemptId,
              availability: 'final',
              availableAt: endsAt,
              rank: 3,
              score: 8,
              totalQuestions: 10,
            }
      )
    );

    await expect(recover(resend)).resolves.toBe('retry');
    expect(await loadQuizRecoveryEnvelope('user', eventId)).toEqual(envelope);
    await expect(recover(resend)).resolves.toBe('recovered_terminal');
    const terminal = state.terminalContext;
    expect(terminal).toMatchObject({ attemptId, eventId });
    expect(await loadQuizRecoveryEnvelope('user', eventId)).toEqual(envelope);
    expect(resend).not.toHaveBeenCalled();
    expect(terminal).not.toBeNull();
    const storedAttempt = await resolveQuizEdgeSessionForAttempt(
      attemptId,
      'user'
    );
    expect(storedAttempt?.eventId).toBe(hasAttemptTicket ? eventId : undefined);
    const result = await fetchQuizResult({
      attemptId: terminal?.attemptId ?? '',
      eventId: terminal?.eventId,
      expectedUserId: 'user',
      baseUrl,
    });
    expect(result).toMatchObject(
      cancelled
        ? { attemptId, availability: 'unavailable', reason: 'event_cancelled' }
        : { attemptId, availability: 'final', rank: 3 }
    );
    expect(state.v2LifecycleStatus).toBe(
      cancelled ? 'event_cancelled' : 'pending_results'
    );
    expect(mockFetch.mock.calls.map(([url]) => url)).toEqual([
      `${baseUrl}/api/quiz/attempts/active?eventId=${eventId}`,
      `${baseUrl}/api/quiz/attempts/active?eventId=${eventId}`,
      `${baseUrl}/api/quiz/attempts/${attemptId}/result?eventId=${eventId}`,
    ]);
    for (const [url, init] of mockFetch.mock.calls) {
      const headers = new Headers(init?.headers);
      expect(headers.get('Authorization')).toBe('Bearer owner-token');
      if (String(url).startsWith(baseUrl))
        expect(headers.has('X-Baci-Quiz-Ticket')).toBe(false);
    }
  } finally {
    global.fetch = originalFetch;
    clock.mockRestore();
    await AsyncStorage.clear();
  }
});
