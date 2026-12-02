import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  jest,
} from '@jest/globals';
import {
  clearQuizPlayerPass,
  getCachedQuizPlayerPass,
  resetEdgeCheckInFallbackCacheForTests,
  saveQuizPlayerPass,
  tryEdgeCheckIn,
} from './quiz-player-pass';

jest.mock('@react-native-async-storage/async-storage', () => ({
  getItem: jest.fn(async () => null),
  setItem: jest.fn(async () => undefined),
  removeItem: jest.fn(async () => undefined),
}));

jest.mock('@/lib/supabase', () => ({
  supabase: {
    auth: {
      getSession: jest.fn(async () => ({
        data: {
          session: {
            access_token: 'supa-access-token',
            user: { id: 'user-1' },
          },
        },
      })),
    },
  },
}));

const VALID_SESSION = {
  admissionId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
  eventId: '11111111-1111-4111-8111-111111111111',
  merchantId: '22222222-2222-4222-8222-222222222222',
  roomId: '11111111-1111-4111-8111-111111111111:room-0000',
  roomIndex: 0,
  leaderboardUsername: 'Ada',
  maxAttempts: 1,
  startsAt: '2026-12-01T09:00:00.000Z',
  endsAt: '2026-12-01T09:15:00.000Z',
  rulesVersion: 'v2',
  reused: false,
  backendMode: 'edge_rooms' as const,
  edgeBaseUrl: 'https://quiz-edge.example.workers.dev',
  ticket: 'bqt1.payload.sig',
};

function makeTestPass(expiresAtMs: number): string {
  const payload = Buffer.from(JSON.stringify({ expiresAtMs }), 'utf8').toString(
    'base64url'
  );
  return `bqp1.${payload}.sig`;
}

const VALID_PASS = makeTestPass(Date.now() + 3_600_000);

describe('quiz-player-pass and tryEdgeCheckIn', () => {
  const originalUrl = process.env.EXPO_PUBLIC_QUIZ_EDGE_URL;
  const originalFetch = global.fetch;

  beforeEach(() => {
    clearQuizPlayerPass('user-1');
    resetEdgeCheckInFallbackCacheForTests();
    process.env.EXPO_PUBLIC_QUIZ_EDGE_URL =
      'https://quiz-edge.example.workers.dev';
  });

  afterEach(() => {
    process.env.EXPO_PUBLIC_QUIZ_EDGE_URL = originalUrl;
    global.fetch = originalFetch;
  });

  it('checks in directly on Cloudflare when a cached bqp1 pass exists', async () => {
    saveQuizPlayerPass(
      'user-1',
      VALID_PASS,
      VALID_SESSION.merchantId,
      VALID_SESSION.eventId
    );
    global.fetch = jest.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => VALID_SESSION,
    })) as unknown as typeof fetch;

    const result = await tryEdgeCheckIn({
      mode: 'live',
      eventId: VALID_SESSION.eventId,
      merchantId: VALID_SESSION.merchantId,
      expectedUserId: 'user-1',
      deviceFingerprint: 'a'.repeat(64),
      body: { termsAccepted: true },
    });

    expect(result?.ticket).toBe('bqt1.payload.sig');
    expect(global.fetch).toHaveBeenCalledWith(
      `https://quiz-edge.example.workers.dev/api/quiz/events/${VALID_SESSION.eventId}/check-in`,
      expect.objectContaining({
        method: 'POST',
        headers: expect.objectContaining({
          'X-Baci-Quiz-Player-Pass': VALID_PASS,
          Authorization: 'Bearer supa-access-token',
        }),
      })
    );
  });

  it('scopes passes by merchant and clears only expired/invalid passes', async () => {
    const m1Pass = makeTestPass(Date.now() + 3_600_000);
    const m2Pass = makeTestPass(Date.now() + 7_200_000);
    saveQuizPlayerPass('user-1', m1Pass, 'merchant-1');
    saveQuizPlayerPass('user-1', m2Pass, 'merchant-2');
    global.fetch = jest.fn(async () => ({
      ok: false,
      status: 401,
      json: async () => ({ code: 'QUIZ_PLAYER_PASS_EXPIRED' }),
    })) as unknown as typeof fetch;

    const result = await tryEdgeCheckIn({
      mode: 'live',
      eventId: VALID_SESSION.eventId,
      merchantId: 'merchant-1',
      expectedUserId: 'user-1',
      deviceFingerprint: 'a'.repeat(64),
      body: { termsAccepted: true },
    });

    expect(result).toBeNull();
    expect(await getCachedQuizPlayerPass('user-1', 'merchant-1')).toBeNull();
    expect((await getCachedQuizPlayerPass('user-1', 'merchant-2'))?.pass).toBe(
      m2Pass
    );
  });

  it('preserves pass on mismatch/non-pass 403, fails closed on malformed pass, and expires 422 cache', async () => {
    saveQuizPlayerPass(
      'user-1',
      'bqp1.not-valid-base64-json.sig',
      'merchant-bad'
    );
    const fetchBad = jest.fn();
    global.fetch = fetchBad as unknown as typeof fetch;
    expect(
      await tryEdgeCheckIn({
        mode: 'live',
        eventId: VALID_SESSION.eventId,
        merchantId: 'merchant-bad',
        expectedUserId: 'user-1',
        deviceFingerprint: 'a'.repeat(64),
        body: { termsAccepted: true },
      })
    ).toBeNull();
    expect(fetchBad).not.toHaveBeenCalled();

    saveQuizPlayerPass('user-1', VALID_PASS, 'merchant-1');
    global.fetch = jest.fn(async () => ({
      ok: false,
      status: 403,
      json: async () => ({ code: 'QUIZ_PLAYER_PASS_MISMATCH' }),
    })) as unknown as typeof fetch;

    expect(
      await tryEdgeCheckIn({
        mode: 'live',
        eventId: VALID_SESSION.eventId,
        merchantId: 'merchant-1',
        expectedUserId: 'user-1',
        deviceFingerprint: 'a'.repeat(64),
        body: { termsAccepted: true },
      })
    ).toBeNull();
    expect((await getCachedQuizPlayerPass('user-1', 'merchant-1'))?.pass).toBe(
      VALID_PASS
    );

    resetEdgeCheckInFallbackCacheForTests();

    const fetch422 = jest.fn(async () => ({
      ok: false,
      status: 422,
      json: async () => ({ code: 'QUIZ_EDGE_CHECK_IN_LIVE_ONLY' }),
    })) as unknown as typeof fetch;
    global.fetch = fetch422;

    const t0 = 1_760_000_000_000;
    expect(
      await tryEdgeCheckIn({
        mode: 'live',
        eventId: VALID_SESSION.eventId,
        merchantId: 'merchant-1',
        expectedUserId: 'user-1',
        deviceFingerprint: 'a'.repeat(64),
        body: { termsAccepted: true },
        nowMs: t0,
      })
    ).toBeNull();
    // Cached within 60s TTL -> does not refetch
    expect(
      await tryEdgeCheckIn({
        mode: 'live',
        eventId: VALID_SESSION.eventId,
        merchantId: 'merchant-1',
        expectedUserId: 'user-1',
        deviceFingerprint: 'a'.repeat(64),
        body: { termsAccepted: true },
        nowMs: t0 + 30_000,
      })
    ).toBeNull();
    expect(fetch422).toHaveBeenCalledTimes(1);

    // Expired after 60s TTL -> retries edge
    expect(
      await tryEdgeCheckIn({
        mode: 'live',
        eventId: VALID_SESSION.eventId,
        merchantId: 'merchant-1',
        expectedUserId: 'user-1',
        deviceFingerprint: 'a'.repeat(64),
        body: { termsAccepted: true },
        nowMs: t0 + 61_000,
      })
    ).toBeNull();
    expect(fetch422).toHaveBeenCalledTimes(2);
  });

  it('resolves cached merchant pass for a previously unseen event and advances last-merchant pointer on clear', async () => {
    const m2Pass = makeTestPass(Date.now() + 7_200_000);
    saveQuizPlayerPass('user-1', VALID_PASS, 'merchant-1');
    saveQuizPlayerPass('user-1', m2Pass, 'merchant-2');
    clearQuizPlayerPass('user-1', 'merchant-2');

    const fetchSpy = jest.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => VALID_SESSION,
    }));
    global.fetch = fetchSpy as unknown as typeof fetch;

    const result = await tryEdgeCheckIn({
      mode: 'live',
      eventId: '99999999-9999-4999-8999-999999999999',
      expectedUserId: 'user-1',
      deviceFingerprint: 'a'.repeat(64),
      body: { termsAccepted: true },
    });

    expect(result?.ticket).toBe('bqt1.payload.sig');
    expect(fetchSpy).toHaveBeenCalledWith(
      expect.stringContaining('/99999999-9999-4999-8999-999999999999/check-in'),
      expect.objectContaining({
        headers: expect.objectContaining({
          'X-Baci-Quiz-Player-Pass': VALID_PASS,
        }),
      })
    );
  });
});
