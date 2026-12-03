import { checkInQuizEdgeEvent } from './quiz-edge-check-in';
import {
  admitWithPlayerPass,
  forgetPlayerPass,
  readPlayerPass,
} from './quiz-player-pass';
import { requestQuizV2 } from './quiz-request';
import { QuizServiceError } from './quiz-types';

jest.mock('./quiz-app-attestation', () => ({
  getQuizAttestationHeaders: async () => ({}),
}));
jest.mock('./quiz-player-pass', () => ({
  admitWithPlayerPass: jest.fn(),
  forgetPlayerPass: jest.fn(),
  passStorageKey: () => 'key',
  readPlayerPass: jest.fn(),
  savePlayerPass: jest.fn(),
}));
jest.mock('./quiz-request', () => ({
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
  process.env.EXPO_PUBLIC_QUIZ_EDGE_ADMISSION_ENABLED = 'true';
});

afterEach(() => {
  if (originalFlag === undefined)
    delete process.env.EXPO_PUBLIC_QUIZ_EDGE_ADMISSION_ENABLED;
  else process.env.EXPO_PUBLIC_QUIZ_EDGE_ADMISSION_ENABLED = originalFlag;
});

it('recovers from a rejected cached pass exactly once with the same check-in request', async () => {
  const invalid = new QuizServiceError('expired', 'QUIZ_PASS_INVALID', 401);
  jest.mocked(readPlayerPass).mockResolvedValue(pass);
  jest.mocked(requestQuizV2).mockResolvedValue({ ...pass, pass: 'bqp1.new' });
  jest.mocked(admitWithPlayerPass).mockRejectedValue(invalid);
  await expect(checkInQuizEdgeEvent(input)).rejects.toBe(invalid);
  expect(forgetPlayerPass).toHaveBeenCalledWith('key');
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

it('requires a live device identity before contacting either service', async () => {
  await expect(
    checkInQuizEdgeEvent({ ...input, deviceFingerprint: null })
  ).rejects.toMatchObject({ code: 'QUIZ_DEVICE_REQUIRED' });
  expect(requestQuizV2).not.toHaveBeenCalled();
  expect(admitWithPlayerPass).not.toHaveBeenCalled();
});
