import { getQuizAttestationHeaders } from './quiz-app-attestation';
import { QuizServiceError } from './quiz-types';
import { runWithLegacyQuizAppAttestation } from './run-with-legacy-quiz-app-attestation';

jest.mock('./quiz-app-attestation', () => ({
  getQuizAttestationHeaders: jest.fn(),
}));

const input = {
  eventId: 'event',
  expectedUserId: 'player',
  mode: 'live',
} as const;
const missingAttestation = new QuizServiceError(
  'Need proof',
  'QUIZ_APP_ATTESTATION_REQUIRED',
  403
);
const appCheck = { 'X-Firebase-AppCheck': 'test-token' };
const mint = jest.mocked(getQuizAttestationHeaders);

beforeEach(() => jest.resetAllMocks());

it('skips the provider when legacy origin permits admission', async () => {
  const request = jest.fn().mockResolvedValue('ticket');
  await expect(runWithLegacyQuizAppAttestation(input, request)).resolves.toBe(
    'ticket'
  );
  expect(mint).not.toHaveBeenCalled();
  expect(request).toHaveBeenCalledTimes(1);
});

it('retries one legacy live request with proof only after origin requires it', async () => {
  const request = jest
    .fn()
    .mockRejectedValueOnce(missingAttestation)
    .mockResolvedValue('ticket');
  mint.mockResolvedValue(appCheck);
  await expect(runWithLegacyQuizAppAttestation(input, request)).resolves.toBe(
    'ticket'
  );
  expect(mint).toHaveBeenCalledTimes(1);
  expect(request.mock.calls).toEqual([[null], [appCheck]]);
});

it('preserves the refusal when the provider yields no proof', async () => {
  const request = jest.fn().mockRejectedValue(missingAttestation);
  mint.mockResolvedValue(null);
  await expect(runWithLegacyQuizAppAttestation(input, request)).rejects.toBe(
    missingAttestation
  );
  expect(request).toHaveBeenCalledTimes(1);
});
