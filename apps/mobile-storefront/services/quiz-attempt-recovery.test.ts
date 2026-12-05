import { jest } from '@jest/globals';
import * as SecureStore from 'expo-secure-store';
import type { FetchImplementation } from '@/types/fetch';
import { clearQuizEdgeSession } from './quiz-edge-session';

const mockFetch = jest.fn<FetchImplementation>();
const mockEdgeFetch = jest.fn<FetchImplementation>();
jest.mock('expo-secure-store', () => ({
  getItemAsync: jest.fn(),
  deleteItemAsync: jest.fn(async () => undefined),
}));
jest.mock('expo/fetch', () => ({
  fetch: (...args: Parameters<typeof fetch>) => mockEdgeFetch(...args),
}));
jest.mock('@/lib/supabase', () => ({
  supabase: {
    auth: {
      getSession: jest.fn(async () => ({
        data: { session: { access_token: 'token', user: { id: 'user-1' } } },
      })),
      getUser: jest.fn(async () => ({ data: { user: { id: 'user-1' } } })),
    },
  },
}));

jest.mock('@/stores/auth-store', () => ({
  useAuthStore: { getState: () => ({ user: null }) },
}));

const { recoverActiveQuizAttempt } =
  require('./quiz-attempt-recovery') as typeof import('./quiz-attempt-recovery');

describe('recoverActiveQuizAttempt', () => {
  const originalFetch = global.fetch;
  const originalWorker = process.env.EXPO_PUBLIC_QUIZ_EDGE_URL;
  beforeEach(() => {
    mockFetch.mockReset();
    mockEdgeFetch.mockReset();
    global.fetch = mockFetch;
  });
  afterEach(() => {
    global.fetch = originalFetch;
    if (originalWorker === undefined)
      delete process.env.EXPO_PUBLIC_QUIZ_EDGE_URL;
    else process.env.EXPO_PUBLIC_QUIZ_EDGE_URL = originalWorker;
    jest.restoreAllMocks();
  });
  it('uses owner-safe event lookup and keeps the fingerprint out of the URL', async () => {
    mockFetch.mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          availability: 'pending_results',
          eventEndsAt: '2026-08-04T12:05:00.000Z',
          serverNow: '2026-08-04T12:05:01.000Z',
        }),
        { status: 200 }
      )
    );
    await recoverActiveQuizAttempt({
      baseUrl: 'https://example.com',
      deviceFingerprint: 'a'.repeat(64),
      eventId: 'event/1',
      expectedUserId: 'user-1',
    });
    const [url, init] = mockFetch.mock.calls[0] ?? [];
    expect(url).toBe(
      'https://example.com/api/quiz/attempts/active?eventId=event%2F1'
    );
    expect(String(url)).not.toContain('a'.repeat(64));
    expect(
      new Headers(init?.headers).get('X-Baci-Quiz-Device-Fingerprint')
    ).toBe('a'.repeat(64));
    expect(new Headers(init?.headers).get('X-Baci-Quiz-Contract')).toBe('2');
  });

  it.each([
    [
      'uses exact owned pinned Worker state',
      'https://edge.example/prefix',
      'user-1',
      false,
      true,
    ],
    [
      'rejects a mismatched Worker',
      'https://other.example/prefix',
      'user-1',
      false,
      false,
    ],
    [
      'requires independent Worker configuration for player-pass tickets',
      undefined,
      'user-1',
      false,
      false,
    ],
    [
      'uses an origin-issued legacy ticket without a Worker pin',
      undefined,
      'user-1',
      false,
      true,
      false,
    ],
    [
      'does not restore another account',
      'https://edge.example/prefix',
      'other-user',
      false,
      false,
    ],
    [
      'ignores expired tickets',
      'https://edge.example/prefix',
      'user-1',
      true,
      false,
    ],
  ])('%s while recovering the active attempt', async (_label, base, storedUser, expired, workerExpected, requiresWorkerPin = true) => {
    if (base === undefined) delete process.env.EXPO_PUBLIC_QUIZ_EDGE_URL;
    else process.env.EXPO_PUBLIC_QUIZ_EDGE_URL = base;
    const eventId = '11111111-1111-4111-8111-111111111111';
    const endsAt = '2026-08-04T12:05:00.000Z';
    const now = expired
      ? '2026-08-04T12:06:00.000Z'
      : '2026-08-04T12:04:00.000Z';
    jest.spyOn(Date, 'now').mockReturnValue(Date.parse(now));
    jest.mocked(SecureStore.getItemAsync).mockResolvedValueOnce(
      JSON.stringify({
        admissionId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
        eventId,
        merchantId: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
        roomId: 'room-1',
        roomIndex: 0,
        leaderboardUsername: 'Ada',
        maxAttempts: 1,
        startsAt: '2026-08-04T12:00:00.000Z',
        endsAt,
        rulesVersion: 'v2',
        reused: false,
        backendMode: 'edge_rooms',
        edgeBaseUrl: 'https://edge.example/prefix/',
        ticket: 'bqt1.payload.sig',
        expectedUserId: storedUser,
        ...(requiresWorkerPin ? { requiresWorkerPin: true } : {}),
      })
    );
    const response = {
      availability: 'pending_results',
      eventEndsAt: endsAt,
      serverNow: now,
    };
    mockFetch.mockResolvedValueOnce(Response.json(response));
    mockEdgeFetch.mockResolvedValueOnce(Response.json(response));
    try {
      await expect(
        recoverActiveQuizAttempt({
          baseUrl: 'https://origin.example',
          eventId,
          expectedUserId: 'user-1',
        })
      ).resolves.toMatchObject(response);
      const path = `/api/quiz/attempts/active?eventId=${eventId}`;
      if (workerExpected) {
        expect(mockFetch).not.toHaveBeenCalled();
        expect(mockEdgeFetch).toHaveBeenCalledWith(
          `https://edge.example/prefix${path}`,
          expect.objectContaining({
            credentials: 'omit',
            redirect: 'error',
            headers: expect.objectContaining({
              'X-Baci-Quiz-Ticket': 'bqt1.payload.sig',
            }),
          })
        );
        const [, init] = mockEdgeFetch.mock.calls[0] ?? [];
        expect(new Headers(init?.headers).has('Authorization')).toBe(false);
      } else {
        expect(mockEdgeFetch).not.toHaveBeenCalled();
        expect(mockFetch).toHaveBeenCalledTimes(1);
        const [url, init] = mockFetch.mock.calls[0] ?? [];
        expect(url).toBe(`https://origin.example${path}`);
        expect(new Headers(init?.headers).get('Authorization')).toBe(
          'Bearer token'
        );
        expect(new Headers(init?.headers).has('X-Baci-Quiz-Ticket')).toBe(
          false
        );
      }
    } finally {
      clearQuizEdgeSession(eventId, 'user-1');
    }
  });
});
