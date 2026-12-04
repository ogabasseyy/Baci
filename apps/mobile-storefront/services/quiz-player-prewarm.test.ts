import { quizPlayerPassStore } from './quiz-player-pass';
import { quizPlayerPrewarm } from './quiz-player-prewarm';
import { requestQuizV2 } from './quiz-request';

jest.mock('@/lib/get-quiz-device-fingerprint', () => ({
  getQuizDeviceFingerprint: async () => 'fingerprint',
}));
jest.mock('./quiz-app-attestation', () => ({
  getQuizAttestationHeaders: async () => ({ 'X-Firebase-AppCheck': 'app' }),
}));
jest.mock('./quiz-player-pass', () => ({
  quizPlayerPassStore: {
    passStorageKey: () => 'key',
    readPlayerPass: async () => null,
    savePlayerPass: jest.fn(),
  },
}));
jest.mock('./quiz-request', () => ({
  getQuizApiBaseUrl: () => 'https://origin.example',
  isSafeQuizEdgeBaseUrl: () => true,
  getQuizAppMetadata: () => ({ platform: 'android', appVersion: '1' }),
  requestQuizV2: jest.fn(),
}));
jest.mock('expo-crypto', () => ({ randomUUID: () => 'request-id' }));
it('coalesces prewarming and requests only a player pass without consenting to rules or reserving a place', async () => {
  const pass = {
    pass: 'bqp1.pass.sig',
    expiresAtMs: 1000,
    edgeBaseUrl: 'https://edge.example',
  };
  jest.mocked(requestQuizV2).mockResolvedValue(pass);
  const a = quizPlayerPrewarm.prewarmQuizPlayerPass('event', 'user', 'rules');
  const b = quizPlayerPrewarm.prewarmQuizPlayerPass('event', 'user', 'rules');
  expect(a).toBe(b);
  await a;
  expect(requestQuizV2).toHaveBeenCalledTimes(1);
  const call = jest.mocked(requestQuizV2).mock.calls[0];
  if (!call) throw new Error('Missing pass prewarm');
  const [path, init] = call;
  expect(call[2].parse(pass)).toEqual(pass);
  expect(path).toBe('/api/quiz/events/event/player-pass');
  expect(JSON.parse(String(init.body))).toMatchObject({
    expectedUserId: 'user',
    termsAccepted: false,
  });
  expect(quizPlayerPassStore.savePlayerPass).toHaveBeenCalledWith(
    'key',
    { origin: 'https://origin.example', rulesVersion: 'rules' },
    pass
  );
});

it('allows another waiting-room entry to prewarm after a transient failure', async () => {
  const request = jest.mocked(requestQuizV2);
  request
    .mockClear()
    .mockRejectedValueOnce(new Error('offline'))
    .mockResolvedValueOnce({ enabled: false });
  await quizPlayerPrewarm.prewarmQuizPlayerPass('event', 'user', 'rules');
  await quizPlayerPrewarm.prewarmQuizPlayerPass('event', 'user', 'rules');
  expect(request).toHaveBeenCalledTimes(2);
});
