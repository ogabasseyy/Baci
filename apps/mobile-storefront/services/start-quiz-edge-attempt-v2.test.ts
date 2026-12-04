import { startQuizAttemptV2 } from './quiz-attempts';
import { clearQuizEdgeSession } from './quiz-edge-session';
import {
  checkInQuizEdgeEvent,
  getQuizEdgeSession,
  startQuizEdgeAttempt,
} from './quiz-edge-transport';
import { QuizServiceError } from './quiz-types';

jest.mock('./quiz', () => ({
  getQuizApiBaseUrl: () => 'https://origin.example',
}));
jest.mock('./quiz-edge-transport', () => ({
  checkInQuizEdgeEvent: jest.fn(),
  getQuizEdgeSession: jest.fn(),
  startQuizEdgeAttempt: jest.fn(),
}));
jest.mock('./quiz-edge-session', () => ({ clearQuizEdgeSession: jest.fn() }));

const input = {
  acceptedRulesVersion: 'v2',
  backendMode: 'edge_rooms',
  deviceFingerprint: 'a'.repeat(64),
  eventId: 'event-1',
  expectedUserId: 'user-1',
  integrityTier: 'device',
  mode: 'live',
  startRequestId: 'start-id',
  termsAccepted: true,
} as const;
const stale = {
  eventId: input.eventId,
  expectedUserId: input.expectedUserId,
  apiOrigin: 'https://origin.example',
  rulesVersion: input.acceptedRulesVersion,
  ticket: 'stale-ticket',
  requiresWorkerPin: true,
} as NonNullable<ReturnType<typeof getQuizEdgeSession>>;
const renewed = { ...stale, ticket: 'renewed-ticket' };
const invalid = new QuizServiceError(
  'Refresh your quiz player pass',
  'QUIZ_PASS_INVALID',
  401
);

beforeEach(() => {
  jest.resetAllMocks();
  jest.mocked(getQuizEdgeSession).mockReturnValue(stale);
  jest.mocked(checkInQuizEdgeEvent).mockResolvedValue(renewed);
});

it.each([
  invalid,
  new QuizServiceError('Ticket expired', 'QUIZ_TICKET_EXPIRED', 401),
])('invalidates a definitively rejected ticket and repeats the same start request once (%s)', async (rejected) => {
  const attempt = { attemptId: 'started' } as Awaited<
    ReturnType<typeof startQuizEdgeAttempt>
  >;
  jest
    .mocked(startQuizEdgeAttempt)
    .mockRejectedValueOnce(rejected)
    .mockResolvedValueOnce(attempt);
  await expect(startQuizAttemptV2(input)).resolves.toBe(attempt);
  expect(clearQuizEdgeSession).toHaveBeenCalledWith(
    input.eventId,
    input.expectedUserId,
    stale.ticket
  );
  expect(checkInQuizEdgeEvent).toHaveBeenCalledTimes(1);
  expect(checkInQuizEdgeEvent).toHaveBeenCalledWith(
    {
      ...input,
      edgeAdmissionEnabled: true,
      checkInRequestId: input.startRequestId,
    },
    { refreshPlayerPass: true }
  );
  expect(startQuizEdgeAttempt).toHaveBeenCalledTimes(2);
  expect(startQuizEdgeAttempt).toHaveBeenNthCalledWith(
    1,
    stale,
    expect.objectContaining({ startRequestId: input.startRequestId })
  );
  expect(startQuizEdgeAttempt).toHaveBeenNthCalledWith(
    2,
    renewed,
    expect.objectContaining({ startRequestId: input.startRequestId })
  );
});

it('does not repeat a failed start on an ambiguous transport error', async () => {
  const networkError = new QuizServiceError(
    'Timed out',
    'QUIZ_REQUEST_TIMEOUT',
    504
  );
  jest.mocked(startQuizEdgeAttempt).mockRejectedValueOnce(networkError);
  await expect(startQuizAttemptV2(input)).rejects.toBe(networkError);
  expect(clearQuizEdgeSession).not.toHaveBeenCalled();
  expect(checkInQuizEdgeEvent).not.toHaveBeenCalled();
  expect(startQuizEdgeAttempt).toHaveBeenCalledTimes(1);
});

it('clears the replacement after a second definitive rejection without starting again', async () => {
  jest.mocked(startQuizEdgeAttempt).mockRejectedValue(invalid);
  await expect(startQuizAttemptV2(input)).rejects.toBe(invalid);
  expect(checkInQuizEdgeEvent).toHaveBeenCalledTimes(1);
  expect(startQuizEdgeAttempt).toHaveBeenCalledTimes(2);
  expect(clearQuizEdgeSession).toHaveBeenLastCalledWith(
    input.eventId,
    input.expectedUserId,
    renewed.ticket
  );
});

it('only clears the original ticket when no safe device context is available', async () => {
  jest.mocked(startQuizEdgeAttempt).mockRejectedValueOnce(invalid);
  await expect(
    startQuizAttemptV2({ ...input, deviceFingerprint: null })
  ).rejects.toBe(invalid);
  expect(clearQuizEdgeSession).toHaveBeenCalledWith(
    input.eventId,
    input.expectedUserId,
    stale.ticket
  );
  expect(checkInQuizEdgeEvent).not.toHaveBeenCalled();
  expect(startQuizEdgeAttempt).toHaveBeenCalledTimes(1);
});

it('does not turn a legacy ticket-only start into a credential-bearing check-in', async () => {
  jest
    .mocked(getQuizEdgeSession)
    .mockReturnValue({ ...stale, requiresWorkerPin: undefined });
  jest.mocked(startQuizEdgeAttempt).mockRejectedValueOnce(invalid);
  await expect(startQuizAttemptV2(input)).rejects.toBe(invalid);
  expect(checkInQuizEdgeEvent).not.toHaveBeenCalled();
  expect(startQuizEdgeAttempt).toHaveBeenCalledTimes(1);
});

it('uses a matching replacement supplied by another check-in without minting again', async () => {
  const attempt = { attemptId: 'started' } as Awaited<
    ReturnType<typeof startQuizEdgeAttempt>
  >;
  jest
    .mocked(getQuizEdgeSession)
    .mockReturnValueOnce(stale)
    .mockReturnValueOnce(renewed);
  jest
    .mocked(startQuizEdgeAttempt)
    .mockRejectedValueOnce(invalid)
    .mockResolvedValueOnce(attempt);
  await expect(startQuizAttemptV2(input)).resolves.toBe(attempt);
  expect(checkInQuizEdgeEvent).not.toHaveBeenCalled();
  expect(startQuizEdgeAttempt).toHaveBeenLastCalledWith(
    renewed,
    expect.objectContaining({ startRequestId: input.startRequestId })
  );
});
