import * as SecureStore from 'expo-secure-store';
import { startQuizAttemptV2 } from './quiz-attempts';
import { saveQuizEdgeSession } from './quiz-edge-session';
import {
  checkInQuizEdgeEvent,
  clearQuizEdgeSession,
  getQuizEdgeSession,
  QUIZ_TICKET_HEADER,
  startQuizEdgeAttempt,
  submitQuizEdgeAnswer,
} from './quiz-edge-transport';

const mockRequestQuizV2 = jest.fn();
const mockGetQuizAttestationHeaders = jest.fn();

jest.mock('./quiz-request', () => ({
  QUIZ_CONTRACT_HEADER: 'X-Baci-Quiz-Contract',
  QUIZ_CONTRACT_VERSION: '2',
  QUIZ_EDGE_READ_TIMEOUT_MS: 4_000,
  QUIZ_REQUEST_TIMEOUT_MS: 15_000,
  getQuizApiBaseUrl: (url?: string) => url ?? 'https://origin.example',
  getQuizAppMetadata: () => ({ appVersion: '2.11.0', platform: 'android' }),
  isSafeQuizEdgeBaseUrl: (url: string) => url.startsWith('https://'),
  requestQuizV2: (...args: unknown[]) => mockRequestQuizV2(...args),
}));

jest.mock('@/services/quiz-auth-headers', () => ({
  getQuizAuthHeaders: jest.fn(async () => ({
    headers: { Authorization: 'Bearer test-jwt' },
  })),
}));

jest.mock('./quiz-app-attestation', () => ({
  getQuizAttestationHeaders: (...args: unknown[]) =>
    mockGetQuizAttestationHeaders(...args),
}));

const EVENT_ID = '11111111-1111-4111-8111-111111111111';
const USER_ID = '22222222-2222-4222-8222-222222222222';
const MERCHANT_ID = '33333333-3333-4333-8333-333333333333';
const ADMISSION_ID = '44444444-4444-4444-8444-444444444444';
const ATTEMPT_ID = '55555555-5555-4555-8555-555555555555';
const QUESTION_ID = '66666666-6666-4666-8666-666666666666';

const MOCK_CHECK_IN = {
  admissionId: ADMISSION_ID,
  eventId: EVENT_ID,
  merchantId: MERCHANT_ID,
  roomId: `quiz-room:${EVENT_ID}:0`,
  roomIndex: 0,
  leaderboardUsername: 'LagosRunner',
  maxAttempts: 1,
  startsAt: '2026-12-01T18:00:00.000Z',
  endsAt: '2026-12-01T18:10:00.000Z',
  rulesVersion: 'live-v1',
  reused: false,
  backendMode: 'edge_rooms' as const,
  edgeBaseUrl: 'https://quiz-edge.ogabassey.com/',
  ticket: 'bqt1.eyJ0ZXN0IjoxfQ.sig123',
};

const MOCK_ATTEMPT_RESPONSE = {
  attemptId: ATTEMPT_ID,
  eventId: EVENT_ID,
  status: 'in_progress' as const,
  serverNow: '2026-12-01T18:00:05.000Z',
  eventEndsAt: '2026-12-01T18:10:00.000Z',
  resultsAvailableAt: '2026-12-01T18:10:00.000Z',
  question: {
    id: QUESTION_ID,
    index: 1,
    total: 10,
    prompt: 'Capital of Lagos State?',
    options: [
      { id: 'opt-a', label: 'Ikeja' },
      { id: 'opt-b', label: 'Abuja' },
    ],
    deadlineAt: '2026-12-01T18:00:15.000Z',
    issuedAt: '2026-12-01T18:00:05.000Z',
    timeLimitSeconds: 10,
  },
};

describe('quiz-edge-transport', () => {
  const originalFetch = global.fetch;

  beforeEach(() => {
    jest.clearAllMocks();
    clearQuizEdgeSession(EVENT_ID, USER_ID);
    mockGetQuizAttestationHeaders.mockResolvedValue({
      'X-Firebase-AppCheck': 'attest-token',
    });
  });

  afterAll(() => {
    global.fetch = originalFetch;
  });

  it('checks in on origin, caches normalized edge session, and starts attempt on edge worker with X-Baci-Quiz-Ticket', async () => {
    mockRequestQuizV2.mockResolvedValue(MOCK_CHECK_IN);
    const fetchMock = jest.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => MOCK_ATTEMPT_RESPONSE,
    });
    global.fetch = fetchMock as unknown as typeof fetch;

    const session = await checkInQuizEdgeEvent({
      acceptedRulesVersion: 'live-v1',
      checkInRequestId: '77777777-7777-4777-8777-777777777777',
      deviceFingerprint: 'a'.repeat(64),
      eventId: EVENT_ID,
      expectedUserId: USER_ID,
      integrityTier: 'device',
      mode: 'live',
      startRequestId: '88888888-8888-4888-8888-888888888888',
      termsAccepted: true,
    });

    expect(session.edgeBaseUrl).toBe('https://quiz-edge.ogabassey.com');
    expect(session.apiOrigin).toBe('https://origin.example');
    expect(getQuizEdgeSession(EVENT_ID, USER_ID)?.ticket).toBe(
      MOCK_CHECK_IN.ticket
    );

    const started = await startQuizEdgeAttempt(session, {
      acceptedRulesVersion: 'live-v1',
      eventId: EVENT_ID,
      integrityTier: 'device',
      startRequestId: '88888888-8888-4888-8888-888888888888',
      termsAccepted: true,
    });

    expect(started.attemptId).toBe(ATTEMPT_ID);
    expect(fetchMock).toHaveBeenCalledWith(
      `https://quiz-edge.ogabassey.com/api/quiz/events/${EVENT_ID}/start`,
      expect.objectContaining({
        method: 'POST',
        headers: expect.objectContaining({
          [QUIZ_TICKET_HEADER]: MOCK_CHECK_IN.ticket,
        }),
      })
    );
  });

  it.each([
    {
      label: 'refreshes an untagged ticket under an explicit origin',
      apiOrigin: undefined,
      baseUrl: 'https://new-origin.example',
      refresh: true,
    },
    {
      label: 'refreshes a ticket tagged for a different origin',
      apiOrigin: 'https://old-origin.example',
      baseUrl: 'https://new-origin.example',
      refresh: true,
    },
    {
      label: 'reuses an untagged ticket under the default origin',
      apiOrigin: undefined,
      baseUrl: undefined,
      refresh: false,
    },
    {
      label: 'reuses a ticket tagged for the current origin',
      apiOrigin: 'https://old-origin.example',
      baseUrl: 'https://old-origin.example',
      refresh: false,
    },
  ])('$label before starting an edge attempt', async ({
    apiOrigin,
    baseUrl,
    refresh,
  }) => {
    saveQuizEdgeSession(EVENT_ID, {
      ...MOCK_CHECK_IN,
      edgeBaseUrl: 'https://old-edge.example',
      expectedUserId: USER_ID,
      apiOrigin,
    });
    mockRequestQuizV2.mockResolvedValue({
      ...MOCK_CHECK_IN,
      edgeBaseUrl: 'https://new-edge.example',
    });
    const fetchMock = jest.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => MOCK_ATTEMPT_RESPONSE,
    });
    global.fetch = fetchMock as unknown as typeof fetch;
    await startQuizAttemptV2({
      acceptedRulesVersion: 'live-v1',
      backendMode: 'edge_rooms',
      baseUrl,
      deviceFingerprint: 'a'.repeat(64),
      eventId: EVENT_ID,
      expectedUserId: USER_ID,
      integrityTier: 'device',
      mode: 'test',
      startRequestId: '88888888-8888-4888-8888-888888888888',
      termsAccepted: true,
    });
    expect(mockRequestQuizV2).toHaveBeenCalledTimes(refresh ? 1 : 0);
    if (refresh)
      expect(mockRequestQuizV2.mock.calls[0]?.[3]).toMatchObject({ baseUrl });
    const edgeHost = refresh ? 'new-edge' : 'old-edge';
    expect(fetchMock.mock.calls.map(([url]) => url)).toEqual([
      `https://${edgeHost}.example/api/quiz/events/${EVENT_ID}/start`,
    ]);
  });

  it('retries submitQuizEdgeAnswer once on transient network drop and succeeds idempotently', async () => {
    const fetchMock = jest
      .fn()
      .mockRejectedValueOnce(new Error('Network request failed'))
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({
          ...MOCK_ATTEMPT_RESPONSE,
          status: 'submitted_pending_results',
          submittedAt: '2026-12-01T18:01:00.000Z',
          question: undefined,
        }),
      });
    global.fetch = fetchMock as unknown as typeof fetch;

    const res = await submitQuizEdgeAnswer(
      { ...MOCK_CHECK_IN, edgeBaseUrl: 'https://quiz-edge.ogabassey.com' },
      {
        attemptId: ATTEMPT_ID,
        questionId: QUESTION_ID,
        answer: 'opt-a',
      }
    );

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(res.status).toBe('submitted_pending_results');
  });

  it('automatically requests attestation challenge and retries startQuizEdgeAttempt on QUIZ_ATTESTATION_REQUIRED', async () => {
    const fetchMock = jest
      .fn()
      .mockResolvedValueOnce({
        ok: false,
        status: 401,
        json: async () => ({
          code: 'QUIZ_ATTESTATION_REQUIRED',
          error: 'Attestation nonce required',
        }),
      })
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({ nonce: 'bqc1.test.nonce', expiresAtMs: 999999 }),
      })
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => MOCK_ATTEMPT_RESPONSE,
      });
    global.fetch = fetchMock as unknown as typeof fetch;

    const started = await startQuizEdgeAttempt(
      { ...MOCK_CHECK_IN, edgeBaseUrl: 'https://quiz-edge.ogabassey.com' },
      {
        acceptedRulesVersion: 'live-v1',
        eventId: EVENT_ID,
        integrityTier: 'device',
        startRequestId: '88888888-8888-4888-8888-888888888888',
        termsAccepted: true,
      }
    );

    expect(started.attemptId).toBe(ATTEMPT_ID);
    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(fetchMock).toHaveBeenNthCalledWith(
      2,
      'https://quiz-edge.ogabassey.com/api/quiz/attestation/challenge',
      expect.objectContaining({ method: 'POST' })
    );
    expect(fetchMock).toHaveBeenNthCalledWith(
      3,
      `https://quiz-edge.ogabassey.com/api/quiz/events/${EVENT_ID}/start`,
      expect.objectContaining({
        headers: expect.objectContaining({
          'X-Baci-Quiz-Attestation-Nonce': 'bqc1.test.nonce',
        }),
      })
    );
  });
});

it('renews an expired cached player pass once and completes admission on the worker', async () => {
  const cache = jest
    .spyOn(require('./quiz-player-pass'), 'readPlayerPass')
    .mockResolvedValue({
      pass: 'bqp1.old.sig',
      expiresAtMs: Date.now() + 1000,
      edgeBaseUrl: 'https://edge.test',
    });
  const bridge = jest
    .spyOn(require('./quiz-player-pass'), 'admitWithPlayerPass')
    .mockRejectedValueOnce(
      new (require('./quiz-types').QuizServiceError)(
        'Expired',
        'QUIZ_PASS_INVALID',
        401
      )
    )
    .mockResolvedValueOnce(MOCK_CHECK_IN);
  const old = process.env.EXPO_PUBLIC_QUIZ_EDGE_ADMISSION_ENABLED;
  process.env.EXPO_PUBLIC_QUIZ_EDGE_ADMISSION_ENABLED = 'true';
  try {
    mockRequestQuizV2.mockReset().mockResolvedValue({
      pass: 'bqp1.new.sig',
      expiresAtMs: Date.now() + 1000,
      edgeBaseUrl: 'https://edge.test',
    });
    const session = await checkInQuizEdgeEvent({
      acceptedRulesVersion: 'live-v1',
      checkInRequestId: 'request',
      deviceFingerprint: 'a'.repeat(64),
      eventId: EVENT_ID,
      expectedUserId: USER_ID,
      integrityTier: 'device',
      mode: 'live',
      startRequestId: 'start',
      termsAccepted: true,
    });
    expect(session.admissionId).toBe(ADMISSION_ID);
    expect(bridge).toHaveBeenCalledTimes(2);
    expect(mockRequestQuizV2).toHaveBeenCalledTimes(1);
  } finally {
    cache.mockRestore();
    bridge.mockRestore();
    if (old === undefined)
      delete process.env.EXPO_PUBLIC_QUIZ_EDGE_ADMISSION_ENABLED;
    else process.env.EXPO_PUBLIC_QUIZ_EDGE_ADMISSION_ENABLED = old;
  }
});

it('loads a pass from the current origin before sending credentials to its worker', async () => {
  const storedPass = jest.spyOn(SecureStore, 'getItemAsync').mockResolvedValue(
    JSON.stringify({
      origin: 'https://old-origin.example',
      rulesVersion: 'live-v1',
      bootstrap: {
        pass: 'bqp1.old.sig',
        expiresAtMs: Date.now() + 1000,
        edgeBaseUrl: 'https://old-edge.example',
      },
    })
  );
  const bridge = jest
    .spyOn(require('./quiz-player-pass'), 'admitWithPlayerPass')
    .mockResolvedValue(MOCK_CHECK_IN);
  const newPass = {
    pass: 'bqp1.new.sig',
    expiresAtMs: Date.now() + 1000,
    edgeBaseUrl: 'https://new-edge.example',
  };
  const old = process.env.EXPO_PUBLIC_QUIZ_EDGE_ADMISSION_ENABLED;
  process.env.EXPO_PUBLIC_QUIZ_EDGE_ADMISSION_ENABLED = 'true';
  try {
    mockRequestQuizV2.mockReset().mockResolvedValue(newPass);
    await checkInQuizEdgeEvent({
      acceptedRulesVersion: 'live-v1',
      baseUrl: 'https://new-origin.example',
      checkInRequestId: 'request',
      deviceFingerprint: 'a'.repeat(64),
      eventId: EVENT_ID,
      expectedUserId: USER_ID,
      integrityTier: 'device',
      mode: 'live',
      startRequestId: 'start',
      termsAccepted: true,
    });
    expect(mockRequestQuizV2).toHaveBeenCalledTimes(1);
    expect(mockRequestQuizV2.mock.calls[0]?.[3]).toMatchObject({
      baseUrl: 'https://new-origin.example',
    });
    expect(bridge).toHaveBeenCalledTimes(1);
    expect(bridge.mock.calls[0]?.[0]).toBe(newPass);
  } finally {
    storedPass.mockRestore();
    bridge.mockRestore();
    if (old === undefined)
      delete process.env.EXPO_PUBLIC_QUIZ_EDGE_ADMISSION_ENABLED;
    else process.env.EXPO_PUBLIC_QUIZ_EDGE_ADMISSION_ENABLED = old;
  }
});
