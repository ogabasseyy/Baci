import { jest } from '@jest/globals';
import { act, renderHook } from '@testing-library/react-native';
import { fetchQuizResult } from '@/services/quiz-results';
import { useQuizResultPolling } from './use-quiz-result-polling';

jest.mock('@/services/quiz-results', () => ({
  fetchQuizResult: jest.fn(),
}));

describe('useQuizResultPolling rank publication grace', () => {
  beforeEach(() => {
    jest.useFakeTimers();
  });

  afterEach(() => {
    jest.clearAllMocks();
    jest.restoreAllMocks();
    jest.useRealTimers();
  });

  it.each([
    [true, 0],
    [false, 0],
    [true, 3600000],
    [true, -3600000],
  ] as const)('stops polling a missing edge rank after grace (known close %s, clock skew %i)', async (knownClose, skew) => {
    jest.spyOn(Math, 'random').mockReturnValue(0.5);
    const missing = {
      attemptId: 'missing',
      availability: 'unavailable' as const,
      reason: 'not_found' as const,
    };
    const onResult = jest.fn();
    const eventEndsAt = knownClose
      ? new Date(Date.now() + 360_000).toISOString()
      : null;
    const serverNow = new Date(Date.now()).toISOString();
    jest.setSystemTime(Date.now() + skew);
    jest.mocked(fetchQuizResult).mockResolvedValue(missing);
    renderHook(() =>
      useQuizResultPolling({
        attemptId: 'missing',
        backendMode: 'edge_rooms',
        enabled: true,
        eventId: 'e',
        eventEndsAt,
        serverNow,
        expectedUserId: 'u',
        onResult,
      })
    );
    await act(async () => {
      await jest.advanceTimersByTimeAsync((knownClose ? 360_000 : 0) + 299_000);
    });
    expect(onResult).not.toHaveBeenCalled();
    await act(async () => {
      await jest.advanceTimersByTimeAsync(35_000);
    });
    expect(onResult).toHaveBeenCalledWith(missing);
    const calls = jest.mocked(fetchQuizResult).mock.calls.length;
    await act(async () => {
      await jest.advanceTimersByTimeAsync(60_000);
    });
    expect(fetchQuizResult).toHaveBeenCalledTimes(calls);
  });
});
