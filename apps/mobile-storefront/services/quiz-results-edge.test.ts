import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  jest,
} from '@jest/globals';
import { requestQuizV2 } from './quiz';
import { resolveQuizEdgeSessionForAttempt } from './quiz-edge-session';
import { fetchQuizResult } from './quiz-results';

jest.mock('expo/fetch', () => ({
  fetch: (...args: Parameters<typeof fetch>) => global.fetch(...args),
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

jest.mock('./quiz', () => ({
  requestQuizV2: jest.fn(),
}));

jest.mock('./quiz-edge-session', () => ({
  resolveQuizEdgeSessionForAttempt: jest.fn(),
}));

const EDGE_SESSION = {
  admissionId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
  eventId: '11111111-1111-4111-8111-111111111111',
  merchantId: '22222222-2222-4222-8222-222222222222',
  roomId: 'room-0001',
  roomIndex: 1,
  leaderboardUsername: 'Ada',
  maxAttempts: 1,
  startsAt: '2026-12-01T09:00:00.000Z',
  endsAt: '2026-12-01T09:15:00.000Z',
  rulesVersion: 'v2',
  reused: false,
  backendMode: 'edge_rooms' as const,
  edgeBaseUrl: 'https://quiz-edge.example.workers.dev',
  ticket: 'bqt1.payload.sig',
  expectedUserId: 'user-1',
};

const VALID_RESULT = {
  attemptId: '33333333-3333-4333-8333-333333333333',
  availability: 'final' as const,
  availableAt: '2026-12-01T09:15:00.000Z',
  rank: 3,
  score: 8,
  totalQuestions: 10,
};

describe('Edge shard result reads', () => {
  const originalFetch = global.fetch;
  const originalWorker = process.env.EXPO_PUBLIC_QUIZ_EDGE_URL;

  beforeEach(() => {
    jest.clearAllMocks();
    process.env.EXPO_PUBLIC_QUIZ_EDGE_URL = EDGE_SESSION.edgeBaseUrl;
    jest
      .spyOn(Date, 'now')
      .mockReturnValue(Date.parse('2026-12-01T09:15:30.000Z'));
  });

  afterEach(() => {
    global.fetch = originalFetch;
    if (originalWorker === undefined)
      delete process.env.EXPO_PUBLIC_QUIZ_EDGE_URL;
    else process.env.EXPO_PUBLIC_QUIZ_EDGE_URL = originalWorker;
    jest.restoreAllMocks();
  });

  it('reads finalized results from Cloudflare ResultShardDO without hitting origin', async () => {
    jest
      .mocked(resolveQuizEdgeSessionForAttempt)
      .mockResolvedValueOnce(EDGE_SESSION);
    global.fetch = jest.fn(async () => ({
      ok: true,
      json: async () => VALID_RESULT,
    })) as unknown as typeof fetch;

    const result = await fetchQuizResult({
      attemptId: VALID_RESULT.attemptId,
      eventId: EDGE_SESSION.eventId,
      expectedUserId: 'user-1',
    });

    expect(result).toMatchObject({ availability: 'final', rank: 3 });
    expect(requestQuizV2).not.toHaveBeenCalled();
    expect(global.fetch).toHaveBeenCalledWith(
      `https://quiz-edge.example.workers.dev/api/quiz/attempts/${VALID_RESULT.attemptId}/result?eventId=${EDGE_SESSION.eventId}`,
      expect.objectContaining({
        redirect: 'error',
        credentials: 'omit',
        headers: expect.objectContaining({
          'X-Baci-Quiz-Ticket': 'bqt1.payload.sig',
          Authorization: 'Bearer supa-access-token',
        }),
      })
    );
  });

  it.each([
    ['inside the standard read grace', 7 * 86_400_000 - 1],
    ['inside extended archive retention', 7 * 86_400_000 + 1],
  ])('uses the pinned ResultShard after gameplay expiry %s', async (_label, ageMs) => {
    const expiry = Date.parse(EDGE_SESSION.endsAt) + 60_000;
    const payload = Buffer.from(
      JSON.stringify({ expiresAtMs: expiry })
    ).toString('base64url');
    const ticket = `bqt1.${payload}.signature`;
    jest.mocked(Date.now).mockReturnValue(expiry + ageMs);
    jest
      .mocked(resolveQuizEdgeSessionForAttempt)
      .mockResolvedValueOnce({ ...EDGE_SESSION, ticket });
    global.fetch = jest.fn(async () =>
      Response.json(VALID_RESULT)
    ) as unknown as typeof fetch;

    await expect(
      fetchQuizResult({
        attemptId: VALID_RESULT.attemptId,
        expectedUserId: 'user-1',
      })
    ).resolves.toMatchObject(VALID_RESULT);
    expect(global.fetch).toHaveBeenCalledTimes(1);
    expect(requestQuizV2).not.toHaveBeenCalled();
  });

  it('uses origin recovery after the pinned Worker rejects an expired archive ticket', async () => {
    jest
      .mocked(Date.now)
      .mockReturnValue(Date.parse(EDGE_SESSION.endsAt) + 8 * 86_400_000);
    jest
      .mocked(resolveQuizEdgeSessionForAttempt)
      .mockResolvedValueOnce(EDGE_SESSION);
    global.fetch = jest.fn(async () =>
      Response.json({ code: 'QUIZ_TICKET_EXPIRED' }, { status: 401 })
    ) as unknown as typeof fetch;
    jest.mocked(requestQuizV2).mockResolvedValueOnce(VALID_RESULT);

    await expect(
      fetchQuizResult({
        attemptId: VALID_RESULT.attemptId,
        expectedUserId: 'user-1',
      })
    ).resolves.toMatchObject(VALID_RESULT);
    expect(global.fetch).toHaveBeenCalledTimes(1);
    expect(requestQuizV2).toHaveBeenCalledTimes(1);
  });

  it('queries origin with the requested event when the ticket belongs to another event', async () => {
    const eventId = '44444444-4444-4444-8444-444444444444';
    jest
      .mocked(resolveQuizEdgeSessionForAttempt)
      .mockResolvedValueOnce(EDGE_SESSION);
    const fetchSpy = jest.fn(async () => ({
      ok: true,
      json: async () => VALID_RESULT,
    }));
    global.fetch = fetchSpy as unknown as typeof fetch;
    jest.mocked(requestQuizV2).mockResolvedValueOnce(VALID_RESULT);

    await fetchQuizResult({
      attemptId: VALID_RESULT.attemptId,
      eventId,
      expectedUserId: 'user-1',
    });

    expect(fetchSpy).not.toHaveBeenCalled();
    expect(requestQuizV2).toHaveBeenCalledWith(
      `/api/quiz/attempts/${VALID_RESULT.attemptId}/result?eventId=${eventId}`,
      { method: 'GET' },
      expect.anything(),
      { expectedUserId: 'user-1' }
    );
  });

  it('falls back to origin when edge shard returns 404', async () => {
    jest
      .mocked(resolveQuizEdgeSessionForAttempt)
      .mockResolvedValueOnce(EDGE_SESSION);
    global.fetch = jest.fn(async () => ({
      ok: false,
      status: 404,
      json: async () => ({ code: 'QUIZ_RESULT_NOT_FOUND' }),
    })) as unknown as typeof fetch;
    jest.mocked(requestQuizV2).mockResolvedValueOnce(VALID_RESULT);

    const result = await fetchQuizResult({
      attemptId: VALID_RESULT.attemptId,
      expectedUserId: 'user-1',
    });

    expect(result).toMatchObject({ availability: 'final', rank: 3 });
    expect(requestQuizV2).toHaveBeenCalledTimes(1);
  });

  it('skips edge read when edge session lacks expectedUserId binding', async () => {
    const unboundSession = { ...EDGE_SESSION, expectedUserId: undefined };
    jest
      .mocked(resolveQuizEdgeSessionForAttempt)
      .mockResolvedValueOnce(unboundSession);
    const fetchSpy = jest.fn();
    global.fetch = fetchSpy as unknown as typeof fetch;
    jest.mocked(requestQuizV2).mockResolvedValueOnce(VALID_RESULT);

    await fetchQuizResult({
      attemptId: VALID_RESULT.attemptId,
      expectedUserId: 'user-1',
    });

    expect(fetchSpy).not.toHaveBeenCalled();
    expect(requestQuizV2).toHaveBeenCalledTimes(1);
  });

  it('falls back to origin on HTTP 200 unavailable/not_found semantic miss', async () => {
    jest
      .mocked(resolveQuizEdgeSessionForAttempt)
      .mockResolvedValueOnce(EDGE_SESSION);
    global.fetch = jest.fn(async () => ({
      ok: true,
      json: async () => ({
        attemptId: VALID_RESULT.attemptId,
        availability: 'unavailable',
        reason: 'not_found',
      }),
    })) as unknown as typeof fetch;
    jest.mocked(requestQuizV2).mockResolvedValueOnce(VALID_RESULT);

    const result = await fetchQuizResult({
      attemptId: VALID_RESULT.attemptId,
      expectedUserId: 'user-1',
    });

    expect(result).toMatchObject({ availability: 'final', rank: 3 });
    expect(requestQuizV2).toHaveBeenCalledTimes(1);
  });

  it.each([
    undefined,
    'https://independent.example',
  ])('uses origin recovery if the exact Worker pin is unavailable (%s)', async (workerUrl) => {
    if (workerUrl === undefined) delete process.env.EXPO_PUBLIC_QUIZ_EDGE_URL;
    else process.env.EXPO_PUBLIC_QUIZ_EDGE_URL = workerUrl;
    jest
      .mocked(resolveQuizEdgeSessionForAttempt)
      .mockResolvedValueOnce(EDGE_SESSION);
    const fetchSpy = jest.fn(async () => Response.json(VALID_RESULT));
    global.fetch = fetchSpy as unknown as typeof fetch;
    jest.mocked(requestQuizV2).mockResolvedValueOnce(VALID_RESULT);

    await expect(
      fetchQuizResult({
        attemptId: VALID_RESULT.attemptId,
        expectedUserId: 'user-1',
      })
    ).resolves.toMatchObject({ availability: 'final' });
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(requestQuizV2).toHaveBeenCalledWith(
      `/api/quiz/attempts/${VALID_RESULT.attemptId}/result?eventId=${EDGE_SESSION.eventId}`,
      { method: 'GET' },
      expect.anything(),
      { expectedUserId: 'user-1' }
    );
  });

  it('skips edge read when edgeBaseUrl uses non-HTTPS non-loopback scheme', async () => {
    const insecureSession = {
      ...EDGE_SESSION,
      edgeBaseUrl: 'http://evil.example.com',
    };
    jest
      .mocked(resolveQuizEdgeSessionForAttempt)
      .mockResolvedValueOnce(insecureSession);
    const fetchSpy = jest.fn();
    global.fetch = fetchSpy as unknown as typeof fetch;
    jest.mocked(requestQuizV2).mockResolvedValueOnce(VALID_RESULT);

    const result = await fetchQuizResult({
      attemptId: VALID_RESULT.attemptId,
      expectedUserId: 'user-1',
    });

    expect(result).toMatchObject({ availability: 'final', rank: 3 });
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(requestQuizV2).toHaveBeenCalledTimes(1);
  });
});
