import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  jest,
} from '@jest/globals';
import { requestQuizV2 } from './quiz';
import {
  resolveQuizEdgeSessionForAttempt,
  resolveQuizEdgeSessionForEvent,
} from './quiz-edge-session';
import { fetchQuizLeaderboard } from './quiz-leaderboard';
import { fetchQuizResult } from './quiz-results';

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
  resolveQuizEdgeSessionForEvent: jest.fn(),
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

const VALID_LEADERBOARD = {
  currentPlayer: null,
  entries: [
    {
      displayName: 'Ada',
      isCurrentCustomer: true,
      rank: 3,
      score: 8,
      status: 'scored' as const,
      submittedAt: '2026-12-01T09:01:11.000Z',
      totalTimeSeconds: 42.5,
    },
  ],
  participantCount: 1,
  status: 'published' as const,
};

describe('Edge shard result and leaderboard reads', () => {
  const originalFetch = global.fetch;

  beforeEach(() => {
    jest.clearAllMocks();
  });

  afterEach(() => {
    global.fetch = originalFetch;
  });

  it('fetchQuizResult reads from Cloudflare ResultShardDO without hitting origin', async () => {
    jest
      .mocked(resolveQuizEdgeSessionForAttempt)
      .mockResolvedValueOnce(EDGE_SESSION);
    global.fetch = jest.fn(async () => ({
      ok: true,
      json: async () => VALID_RESULT,
    })) as unknown as typeof fetch;

    const result = await fetchQuizResult({
      attemptId: VALID_RESULT.attemptId,
      expectedUserId: 'user-1',
    });

    expect(result.rank).toBe(3);
    expect(requestQuizV2).not.toHaveBeenCalled();
    expect(global.fetch).toHaveBeenCalledWith(
      `https://quiz-edge.example.workers.dev/api/quiz/attempts/${VALID_RESULT.attemptId}/result`,
      expect.objectContaining({
        headers: expect.objectContaining({
          'X-Baci-Quiz-Ticket': 'bqt1.payload.sig',
          Authorization: 'Bearer supa-access-token',
        }),
      })
    );
  });

  it('fetchQuizResult falls back to origin when edge shard returns 404', async () => {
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

    expect(result.rank).toBe(3);
    expect(requestQuizV2).toHaveBeenCalledTimes(1);
  });

  it('fetchQuizLeaderboard reads from Cloudflare ResultShardDO without hitting origin', async () => {
    jest
      .mocked(resolveQuizEdgeSessionForEvent)
      .mockResolvedValueOnce(EDGE_SESSION);
    global.fetch = jest.fn(async () => ({
      ok: true,
      json: async () => VALID_LEADERBOARD,
    })) as unknown as typeof fetch;

    const board = await fetchQuizLeaderboard({
      eventId: EDGE_SESSION.eventId,
      expectedUserId: 'user-1',
    });

    expect(board.status).toBe('published');
    expect(requestQuizV2).not.toHaveBeenCalled();
  });

  it('fetchQuizLeaderboard falls back to origin when edge shard returns 404', async () => {
    jest
      .mocked(resolveQuizEdgeSessionForEvent)
      .mockResolvedValueOnce(EDGE_SESSION);
    global.fetch = jest.fn(async () => ({
      ok: false,
      status: 404,
      json: async () => ({ code: 'QUIZ_LEADERBOARD_NOT_FOUND' }),
    })) as unknown as typeof fetch;
    jest.mocked(requestQuizV2).mockResolvedValueOnce(VALID_LEADERBOARD);

    const board = await fetchQuizLeaderboard({
      eventId: EDGE_SESSION.eventId,
      expectedUserId: 'user-1',
    });

    expect(board.status).toBe('published');
    expect(requestQuizV2).toHaveBeenCalledTimes(1);
  });

  it('skips edge read and falls back to origin when edge session lacks expectedUserId binding', async () => {
    const unboundSession = { ...EDGE_SESSION, expectedUserId: undefined };
    jest
      .mocked(resolveQuizEdgeSessionForAttempt)
      .mockResolvedValueOnce(unboundSession);
    jest
      .mocked(resolveQuizEdgeSessionForEvent)
      .mockResolvedValueOnce(unboundSession);
    const fetchSpy = jest.fn();
    global.fetch = fetchSpy as unknown as typeof fetch;
    jest.mocked(requestQuizV2).mockResolvedValueOnce(VALID_RESULT);
    jest.mocked(requestQuizV2).mockResolvedValueOnce(VALID_LEADERBOARD);

    await fetchQuizResult({
      attemptId: VALID_RESULT.attemptId,
      expectedUserId: 'user-1',
    });
    await fetchQuizLeaderboard({
      eventId: EDGE_SESSION.eventId,
      expectedUserId: 'user-1',
    });

    expect(fetchSpy).not.toHaveBeenCalled();
    expect(requestQuizV2).toHaveBeenCalledTimes(2);
  });

  it('logs a warning on non-404 edge read failure and falls back to origin', async () => {
    const warnSpy = jest
      .spyOn(console, 'warn')
      .mockImplementation(() => undefined);
    jest
      .mocked(resolveQuizEdgeSessionForEvent)
      .mockResolvedValueOnce(EDGE_SESSION);
    global.fetch = jest.fn(async () => ({
      ok: false,
      status: 503,
      json: async () => ({ code: 'QUIZ_EDGE_UNAVAILABLE' }),
    })) as unknown as typeof fetch;
    jest.mocked(requestQuizV2).mockResolvedValueOnce(VALID_LEADERBOARD);

    try {
      const board = await fetchQuizLeaderboard({
        eventId: EDGE_SESSION.eventId,
        expectedUserId: 'user-1',
      });
      expect(board.status).toBe('published');
      expect(warnSpy).toHaveBeenCalledWith(
        '[quiz-edge] leaderboard read fallback',
        expect.objectContaining({ status: 503 })
      );
      expect(requestQuizV2).toHaveBeenCalledTimes(1);
    } finally {
      warnSpy.mockRestore();
    }
  });

  it('fetchQuizResult falls back to origin on HTTP 200 unavailable/not_found semantic miss', async () => {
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

    expect(result.rank).toBe(3);
    expect(requestQuizV2).toHaveBeenCalledTimes(1);
  });

  it('fetchQuizLeaderboard falls back to origin on HTTP 200 live_hidden semantic miss', async () => {
    jest
      .mocked(resolveQuizEdgeSessionForEvent)
      .mockResolvedValueOnce(EDGE_SESSION);
    global.fetch = jest.fn(async () => ({
      ok: true,
      json: async () => ({
        currentPlayer: null,
        entries: [],
        participantCount: null,
        status: 'live_hidden',
      }),
    })) as unknown as typeof fetch;
    jest.mocked(requestQuizV2).mockResolvedValueOnce(VALID_LEADERBOARD);

    const board = await fetchQuizLeaderboard({
      eventId: EDGE_SESSION.eventId,
      expectedUserId: 'user-1',
    });

    expect(board.status).toBe('published');
    expect(requestQuizV2).toHaveBeenCalledTimes(1);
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

    expect(result.rank).toBe(3);
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(requestQuizV2).toHaveBeenCalledTimes(1);
  });
});
