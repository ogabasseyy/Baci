import { admitWithPlayerPass } from './admit-with-player-pass';
import { getQuizAttestationHeaders } from './quiz-app-attestation';
import { checkInQuizEdgeEvent } from './quiz-edge-check-in';
import { quizPlayerPassStore } from './quiz-player-pass';
import { quizPlayerPrewarm } from './quiz-player-prewarm';
import { requestQuizV2 } from './quiz-request';
import { QuizServiceError } from './quiz-types';

jest.mock('./quiz-app-attestation', () => ({
  getQuizAttestationHeaders: jest.fn(),
}));
jest.mock('./quiz-edge-session', () => ({
  ...jest.requireActual('./quiz-edge-session'),
  saveQuizEdgeSession: jest.fn(),
}));
jest.mock('@/lib/get-quiz-device-fingerprint', () => ({
  getQuizDeviceFingerprint: async () => 'a'.repeat(64),
}));
jest.mock('expo-crypto', () => ({ randomUUID: () => 'warm-request' }));
jest.mock('./admit-with-player-pass', () => ({
  admitWithPlayerPass: jest.fn(),
}));
jest.mock('./quiz-player-pass', () => ({
  quizPlayerPassStore: {
    forgetPlayerPass: jest.fn(),
    passStorageKey: () => 'key',
    readPlayerPass: jest.fn(),
    savePlayerPass: jest.fn(),
  },
}));
jest.mock('./quiz-request', () => ({
  getQuizApiBaseUrl: (url?: string) => url ?? 'https://origin.example',
  getQuizAppMetadata: () => ({ appVersion: '1', platform: 'ios' }),
  isSafeQuizEdgeBaseUrl: () => true,
  requestQuizV2: jest.fn(),
}));
const input = {
  acceptedRulesVersion: 'rules',
  checkInRequestId: 'check-in',
  deviceFingerprint: 'a'.repeat(64),
  eventId: 'event',
  expectedUserId: 'user',
  edgeAdmissionEnabled: true,
  integrityTier: 'strong',
  mode: 'live',
  startRequestId: 'start',
  termsAccepted: true,
} as const;
const pass = {
  pass: 'bqp1.old',
  expiresAtMs: 2000,
  edgeBaseUrl: 'https://edge.example',
};
const originalFlag = process.env.EXPO_PUBLIC_QUIZ_EDGE_ADMISSION_ENABLED;
beforeEach(() => {
  jest.resetAllMocks();
  jest
    .mocked(getQuizAttestationHeaders)
    .mockResolvedValue({ 'X-Firebase-AppCheck': 'token' });
  process.env.EXPO_PUBLIC_QUIZ_EDGE_ADMISSION_ENABLED = 'true';
});
afterEach(() => {
  if (originalFlag === undefined)
    delete process.env.EXPO_PUBLIC_QUIZ_EDGE_ADMISSION_ENABLED;
  else process.env.EXPO_PUBLIC_QUIZ_EDGE_ADMISSION_ENABLED = originalFlag;
});
it('recovers from a rejected cached pass exactly once with the same check-in request', async () => {
  const invalid = new QuizServiceError('expired', 'QUIZ_PASS_INVALID', 401);
  jest.mocked(quizPlayerPassStore.readPlayerPass).mockResolvedValue(pass);
  jest.mocked(requestQuizV2).mockResolvedValue({ ...pass, pass: 'bqp1.new' });
  jest.mocked(admitWithPlayerPass).mockRejectedValue(invalid);
  await expect(checkInQuizEdgeEvent(input)).rejects.toBe(invalid);
  expect(quizPlayerPassStore.forgetPlayerPass).toHaveBeenCalledWith('key');
  expect(requestQuizV2).toHaveBeenCalledTimes(1);
  const admissions = jest.mocked(admitWithPlayerPass).mock.calls;
  expect(admissions.map(([bootstrap]) => bootstrap.pass)).toEqual([
    'bqp1.old',
    'bqp1.new',
  ]);
  expect(admissions[1]?.[2]).toBe(admissions[0]?.[2]);
  expect(JSON.parse(admissions[0]?.[2] ?? '{}').checkInRequestId).toBe(
    'check-in'
  );
});
it('does not mint when a legacy event accepts normal origin check-in', async () => {
  jest.mocked(requestQuizV2).mockResolvedValue({
    ticket: 'signed-ticket',
    edgeBaseUrl: pass.edgeBaseUrl,
  });
  await expect(
    checkInQuizEdgeEvent({ ...input, edgeAdmissionEnabled: false })
  ).resolves.toMatchObject({ ticket: 'signed-ticket' });
  expect(getQuizAttestationHeaders).not.toHaveBeenCalled();
  expect(admitWithPlayerPass).not.toHaveBeenCalled();
  expect(requestQuizV2).toHaveBeenCalledTimes(1);
});
it('mints once if legacy origin requires existing app attestation', async () => {
  jest
    .mocked(requestQuizV2)
    .mockRejectedValueOnce(
      new QuizServiceError(
        'attestation required',
        'QUIZ_APP_ATTESTATION_REQUIRED',
        403
      )
    )
    .mockResolvedValueOnce({
      ticket: 'signed-ticket',
      edgeBaseUrl: pass.edgeBaseUrl,
    });
  await expect(
    checkInQuizEdgeEvent({ ...input, edgeAdmissionEnabled: false })
  ).resolves.toMatchObject({ ticket: 'signed-ticket' });
  expect(getQuizAttestationHeaders).toHaveBeenCalledTimes(1);
  expect(requestQuizV2).toHaveBeenCalledTimes(2);
});

it('does not switch a pinned event to the legacy ledger during a pause', async () => {
  process.env.EXPO_PUBLIC_QUIZ_EDGE_ADMISSION_ENABLED = 'false';
  await expect(checkInQuizEdgeEvent(input)).rejects.toMatchObject({
    code: 'QUIZ_EDGE_ADMISSION_DISABLED',
  });
  expect(requestQuizV2).not.toHaveBeenCalled();
  expect(getQuizAttestationHeaders).not.toHaveBeenCalled();
});

it('requires a live device identity before contacting either service', async () => {
  await expect(
    checkInQuizEdgeEvent({ ...input, deviceFingerprint: null })
  ).rejects.toMatchObject({ code: 'QUIZ_DEVICE_REQUIRED' });
  expect(requestQuizV2).not.toHaveBeenCalled();
  expect(admitWithPlayerPass).not.toHaveBeenCalled();
});

it.each([
  { label: 'reuses a matching prewarm', warmResult: pass, originRequests: 1 },
  {
    label: 'falls back to authoritative check-in when prewarm is ineligible',
    warmResult: { enabled: false },
    originRequests: 2,
  },
  {
    label: 'falls back to authoritative check-in when prewarm fails',
    warmResult: new Error('offline'),
    originRequests: 2,
  },
  {
    label: 'ignores a prewarm for a different origin',
    warmResult: pass,
    originRequests: 2,
    override: { baseUrl: 'https://other.example' },
  },
  {
    label: 'ignores a prewarm for a different device',
    warmResult: pass,
    originRequests: 2,
    override: { deviceFingerprint: 'b'.repeat(64) },
  },
  {
    label: 'ignores a prewarm for different rules',
    warmResult: pass,
    originRequests: 2,
    override: { acceptedRulesVersion: 'other' },
  },
])('$label while the warm request is in flight', async ({
  warmResult,
  originRequests,
  override,
}) => {
  let finishWarm!: () => void;
  let warmStarted!: () => void;
  const warmRequest = new Promise<typeof warmResult>((resolve, reject) => {
    finishWarm = () => {
      if (warmResult instanceof Error) reject(warmResult);
      else resolve(warmResult);
    };
  });
  const started = new Promise<void>((resolve) => {
    warmStarted = resolve;
  });
  const request = jest.mocked(requestQuizV2);
  request
    .mockImplementationOnce(() => {
      warmStarted();
      return warmRequest as ReturnType<typeof requestQuizV2>;
    })
    .mockResolvedValue(pass);
  jest.mocked(quizPlayerPassStore.readPlayerPass).mockResolvedValue(null);
  jest.mocked(admitWithPlayerPass).mockResolvedValue({
    eventId: input.eventId,
    edgeBaseUrl: pass.edgeBaseUrl,
  } as Awaited<ReturnType<typeof admitWithPlayerPass>>);
  const warming = quizPlayerPrewarm.prewarmQuizPlayerPass(
    input.eventId,
    input.expectedUserId,
    input.acceptedRulesVersion
  );
  await started;
  const checkIn = checkInQuizEdgeEvent({ ...input, ...override });
  await Promise.resolve();
  finishWarm();
  await Promise.all([warming, checkIn]);
  expect(request).toHaveBeenCalledTimes(originRequests);
  expect(getQuizAttestationHeaders).toHaveBeenCalledTimes(originRequests);
  expect(
    JSON.parse(jest.mocked(admitWithPlayerPass).mock.calls[0]?.[2] ?? '{}')
  ).toMatchObject({
    termsAccepted: true,
    checkInRequestId: input.checkInRequestId,
  });
});

it.each([
  'QUIZ_EDGE_TRANSPORT_FAILED',
  'QUIZ_EDGE_URL_MISMATCH',
])('evicts an unusable Worker pass without replaying a failed check-in (%s)', async (code) => {
  let stored = pass as typeof pass | null;
  jest
    .mocked(quizPlayerPassStore.readPlayerPass)
    .mockImplementation(async () => stored);
  jest
    .mocked(quizPlayerPassStore.forgetPlayerPass)
    .mockImplementation(async () => {
      stored = null;
    });
  const unavailable = new QuizServiceError('Worker unavailable', code, 503);
  const nextPass = {
    ...pass,
    pass: 'bqp1.new',
    edgeBaseUrl: 'https://new-edge.example',
  };
  jest.mocked(requestQuizV2).mockResolvedValue(nextPass);
  jest
    .mocked(admitWithPlayerPass)
    .mockRejectedValueOnce(unavailable)
    .mockResolvedValueOnce({
      ticket: 'signed-ticket',
      edgeBaseUrl: nextPass.edgeBaseUrl,
    } as Awaited<ReturnType<typeof admitWithPlayerPass>>);

  await expect(checkInQuizEdgeEvent(input)).rejects.toBe(unavailable);
  expect(requestQuizV2).not.toHaveBeenCalled();
  expect(admitWithPlayerPass).toHaveBeenCalledTimes(1);
  expect(quizPlayerPassStore.forgetPlayerPass).toHaveBeenCalledWith('key');

  await expect(checkInQuizEdgeEvent(input)).resolves.toMatchObject({
    edgeBaseUrl: nextPass.edgeBaseUrl,
  });
  expect(requestQuizV2).toHaveBeenCalledTimes(1);
  const admissions = jest.mocked(admitWithPlayerPass).mock.calls;
  expect(admissions[1]?.[0]).toBe(nextPass);
  expect(admissions[1]?.[2]).toBe(admissions[0]?.[2]);
});

it('retains the cached pass when the Worker returns a definitive application error', async () => {
  jest.mocked(quizPlayerPassStore.readPlayerPass).mockResolvedValue(pass);
  const unavailable = new QuizServiceError(
    'Control data stale',
    'QUIZ_CONTROL_STATE_STALE',
    503
  );
  jest.mocked(admitWithPlayerPass).mockRejectedValueOnce(unavailable);

  await expect(checkInQuizEdgeEvent(input)).rejects.toBe(unavailable);
  expect(quizPlayerPassStore.forgetPlayerPass).not.toHaveBeenCalled();
  expect(requestQuizV2).not.toHaveBeenCalled();
});

it('rejects absent attestation before sending a pinned-event origin check-in', async () => {
  jest.mocked(getQuizAttestationHeaders).mockResolvedValueOnce(null);
  await expect(checkInQuizEdgeEvent(input)).rejects.toMatchObject({
    code: 'QUIZ_ATTESTATION_REQUIRED',
    status: 401,
  });
  expect(requestQuizV2).not.toHaveBeenCalled();
  expect(admitWithPlayerPass).not.toHaveBeenCalled();
});

it.each([
  true,
  false,
])('does not save an origin ticket with an untrusted Worker URL (edge lane: %s)', async (edgeAdmissionEnabled) => {
  const saved = process.env.EXPO_PUBLIC_QUIZ_EDGE_URL;
  process.env.EXPO_PUBLIC_QUIZ_EDGE_URL = 'https://edge.example/prefix';
  try {
    jest.mocked(requestQuizV2).mockResolvedValueOnce({
      ticket: 'signed-ticket',
      edgeBaseUrl: 'https://untrusted.example',
    });
    await expect(
      checkInQuizEdgeEvent({ ...input, edgeAdmissionEnabled })
    ).rejects.toMatchObject({
      code: 'QUIZ_EDGE_URL_MISMATCH',
    });
    expect(admitWithPlayerPass).not.toHaveBeenCalled();
  } finally {
    if (saved === undefined) delete process.env.EXPO_PUBLIC_QUIZ_EDGE_URL;
    else process.env.EXPO_PUBLIC_QUIZ_EDGE_URL = saved;
  }
});
