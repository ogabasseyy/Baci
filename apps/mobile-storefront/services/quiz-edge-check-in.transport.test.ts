import * as SecureStore from 'expo-secure-store';
import { checkInQuizEdgeEvent } from './quiz-edge-check-in';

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

beforeEach(() => {
  jest.clearAllMocks();
  mockGetQuizAttestationHeaders.mockResolvedValue({
    'X-Firebase-AppCheck': 'test-token',
  });
});

it('renews an expired cached player pass once and completes admission on the worker', async () => {
  const cache = jest
    .spyOn(require('./quiz-player-pass').quizPlayerPassStore, 'readPlayerPass')
    .mockResolvedValue({
      pass: 'bqp1.old.sig',
      expiresAtMs: Date.now() + 1000,
      edgeBaseUrl: 'https://edge.test',
    });
  const bridge = jest
    .spyOn(require('./admit-with-player-pass'), 'admitWithPlayerPass')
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
      edgeAdmissionEnabled: true,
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
    .spyOn(require('./admit-with-player-pass'), 'admitWithPlayerPass')
    .mockResolvedValue(MOCK_CHECK_IN);
  const newPass = {
    pass: 'bqp1.new.sig',
    expiresAtMs: Date.now() + 1000,
    edgeBaseUrl: 'https://new-edge.example/quiz-proxy/v2/',
  };
  const old = process.env.EXPO_PUBLIC_QUIZ_EDGE_ADMISSION_ENABLED;
  process.env.EXPO_PUBLIC_QUIZ_EDGE_ADMISSION_ENABLED = 'true';
  try {
    mockRequestQuizV2.mockReset().mockResolvedValue(newPass);
    const session = await checkInQuizEdgeEvent({
      acceptedRulesVersion: 'live-v1',
      baseUrl: 'https://new-origin.example',
      edgeAdmissionEnabled: true,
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
    expect(session.edgeBaseUrl).toBe('https://new-edge.example/quiz-proxy/v2');
    expect(session.requiresWorkerPin).toBe(true);
  } finally {
    storedPass.mockRestore();
    bridge.mockRestore();
    if (old === undefined)
      delete process.env.EXPO_PUBLIC_QUIZ_EDGE_ADMISSION_ENABLED;
    else process.env.EXPO_PUBLIC_QUIZ_EDGE_ADMISSION_ENABLED = old;
  }
});

it('bypasses stale cached and warming passes on a forced revision refresh', async () => {
  const read = jest.spyOn(
    require('./quiz-player-pass').quizPlayerPassStore,
    'readPlayerPass'
  );
  const warming = jest.spyOn(
    require('./quiz-player-prewarm').quizPlayerPrewarm,
    'readWarmingQuizPlayerPass'
  );
  const bridge = jest
    .spyOn(require('./admit-with-player-pass'), 'admitWithPlayerPass')
    .mockResolvedValue(MOCK_CHECK_IN);
  const freshPass = {
    pass: 'bqp1.fresh.sig',
    expiresAtMs: Date.now() + 1000,
    edgeBaseUrl: 'https://edge.test',
  };
  const previous = process.env.EXPO_PUBLIC_QUIZ_EDGE_ADMISSION_ENABLED;
  process.env.EXPO_PUBLIC_QUIZ_EDGE_ADMISSION_ENABLED = 'true';
  try {
    mockRequestQuizV2.mockReset().mockResolvedValue(freshPass);
    await checkInQuizEdgeEvent(
      {
        acceptedRulesVersion: 'live-v1',
        checkInRequestId: 'request',
        deviceFingerprint: 'a'.repeat(64),
        edgeAdmissionEnabled: true,
        eventId: EVENT_ID,
        expectedUserId: USER_ID,
        integrityTier: 'device',
        mode: 'live',
        startRequestId: 'start',
        termsAccepted: true,
      },
      { refreshPlayerPass: true }
    );
    expect(read).not.toHaveBeenCalled();
    expect(warming).not.toHaveBeenCalled();
    expect(mockRequestQuizV2).toHaveBeenCalledTimes(1);
    expect(bridge).toHaveBeenCalledTimes(1);
    expect(bridge.mock.calls[0]?.[0]).toBe(freshPass);
  } finally {
    read.mockRestore();
    warming.mockRestore();
    bridge.mockRestore();
    if (previous === undefined)
      delete process.env.EXPO_PUBLIC_QUIZ_EDGE_ADMISSION_ENABLED;
    else process.env.EXPO_PUBLIC_QUIZ_EDGE_ADMISSION_ENABLED = previous;
  }
});
