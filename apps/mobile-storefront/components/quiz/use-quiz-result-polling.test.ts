import { jest } from '@jest/globals';
import { act, renderHook, waitFor } from '@testing-library/react-native';
import { AppState, type AppStateStatus } from 'react-native';
import { fetchQuizResult } from '@/services/quiz-results';
import { useQuizResultPolling } from './use-quiz-result-polling';

jest.mock('@/services/quiz-results', () => ({
  fetchQuizResult: jest.fn(),
}));

describe('useQuizResultPolling', () => {
  beforeEach(() => {
    jest.useFakeTimers();
  });

  afterEach(() => {
    jest.clearAllMocks();
    jest.restoreAllMocks();
    jest.useRealTimers();
  });

  it('backs off after consecutive result request failures', async () => {
    // Centre of the retry spread, so the delays are exactly 5 s and 10 s.
    jest.spyOn(Math, 'random').mockReturnValue(0.5);
    jest.mocked(fetchQuizResult).mockRejectedValue(new Error('offline'));

    renderHook(() =>
      useQuizResultPolling({
        attemptId: 'attempt-1',
        enabled: true,
        eventId: null,
        expectedUserId: 'user-1',
        onResult: jest.fn(),
      })
    );
    await waitFor(() => expect(fetchQuizResult).toHaveBeenCalledTimes(1));
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });

    await act(async () => {
      jest.advanceTimersByTime(4_999);
      await Promise.resolve();
    });
    expect(fetchQuizResult).toHaveBeenCalledTimes(1);

    await act(async () => {
      await jest.advanceTimersByTimeAsync(1);
    });
    expect(fetchQuizResult).toHaveBeenCalledTimes(2);

    await act(async () => {
      jest.advanceTimersByTime(9_999);
      await Promise.resolve();
    });
    expect(fetchQuizResult).toHaveBeenCalledTimes(2);

    await act(async () => {
      await jest.advanceTimersByTimeAsync(1);
    });
    expect(fetchQuizResult).toHaveBeenCalledTimes(3);
  });

  it('pauses pending-result polling while the app is backgrounded', async () => {
    const listeners: Array<(state: AppStateStatus) => void> = [];
    jest
      .spyOn(AppState, 'addEventListener')
      .mockImplementation((_type, listener) => {
        listeners.push(listener);
        return { remove: jest.fn() };
      });
    jest.mocked(fetchQuizResult).mockResolvedValue({
      attemptId: 'attempt-1',
      availability: 'pending',
      availableAt: null,
    });
    renderHook(() =>
      useQuizResultPolling({
        attemptId: 'attempt-1',
        enabled: true,
        eventId: null,
        expectedUserId: 'user-1',
        onResult: jest.fn(),
      })
    );
    await waitFor(() => expect(fetchQuizResult).toHaveBeenCalledTimes(1));
    act(() => listeners[0]?.('background'));
    await act(async () => {
      jest.advanceTimersByTime(5_000);
      await Promise.resolve();
    });
    expect(fetchQuizResult).toHaveBeenCalledTimes(1);
    act(() => listeners[0]?.('active'));
    await waitFor(() => expect(fetchQuizResult).toHaveBeenCalledTimes(2));
  });

  it('resumes polling when the app returns while a result request is in flight', async () => {
    const listeners: Array<(state: AppStateStatus) => void> = [];
    jest
      .spyOn(AppState, 'addEventListener')
      .mockImplementation((_type, listener) => {
        listeners.push(listener);
        return { remove: jest.fn() };
      });
    let resolveFirst!: (result: {
      attemptId: string;
      availability: 'pending';
      availableAt: null;
    }) => void;
    const firstRequest = new Promise<{
      attemptId: string;
      availability: 'pending';
      availableAt: null;
    }>((resolve) => {
      resolveFirst = resolve;
    });
    jest
      .mocked(fetchQuizResult)
      .mockReturnValueOnce(firstRequest)
      .mockResolvedValueOnce({
        attemptId: 'attempt-1',
        availability: 'final',
        availableAt: '2026-08-09T20:26:20.000Z',
        rank: 1,
        score: 4,
        totalQuestions: 5,
      });

    renderHook(() =>
      useQuizResultPolling({
        attemptId: 'attempt-1',
        enabled: true,
        eventId: null,
        expectedUserId: 'user-1',
        onResult: jest.fn(),
      })
    );
    await waitFor(() => expect(fetchQuizResult).toHaveBeenCalledTimes(1));
    act(() => {
      listeners[0]?.('background');
      listeners[0]?.('active');
    });
    expect(fetchQuizResult).toHaveBeenCalledTimes(1);

    await act(async () => {
      resolveFirst({
        attemptId: 'attempt-1',
        availability: 'pending',
        availableAt: null,
      });
      await Promise.resolve();
      await Promise.resolve();
    });

    await waitFor(() => expect(fetchQuizResult).toHaveBeenCalledTimes(2));
  });

  it('does not apply a result after the authenticated account changes', async () => {
    let resolveFirst!: (result: {
      attemptId: string;
      availability: 'final';
      availableAt: string;
      rank: number;
      score: number;
      totalQuestions: number;
    }) => void;
    const firstRequest = new Promise<{
      attemptId: string;
      availability: 'final';
      availableAt: string;
      rank: number;
      score: number;
      totalQuestions: number;
    }>((resolve) => {
      resolveFirst = resolve;
    });
    const onResult = jest.fn();
    let currentUserId = 'user-1';
    jest.mocked(fetchQuizResult).mockReturnValueOnce(firstRequest);

    renderHook(() =>
      useQuizResultPolling({
        attemptId: 'attempt-1',
        enabled: true,
        eventId: null,
        expectedUserId: 'user-1',
        getCurrentUserId: () => currentUserId,
        onResult,
      })
    );
    await waitFor(() => expect(fetchQuizResult).toHaveBeenCalledTimes(1));

    currentUserId = 'user-2';
    await act(async () => {
      resolveFirst({
        attemptId: 'attempt-1',
        availability: 'final',
        availableAt: '2026-08-09T20:26:20.000Z',
        rank: 1,
        score: 4,
        totalQuestions: 5,
      });
      await Promise.resolve();
    });

    expect(onResult).not.toHaveBeenCalled();
    act(() => jest.advanceTimersByTime(30_000));
    expect(fetchQuizResult).toHaveBeenCalledTimes(1);
  });

  it('wakes right after edgeEndsAt using server closeJitterMs and postClose pollAfterMs instead of sleeping 30 s', async () => {
    jest.spyOn(Math, 'random').mockReturnValue(0.5);
    const now = Date.now();
    const edgeEndsAt = new Date(now + 4_000).toISOString();
    const onResult = jest.fn();

    jest
      .mocked(fetchQuizResult)
      .mockImplementationOnce(async (input) => {
        input.onPacingUpdate?.({
          closeJitterMs: 300,
          edgeEndsAt,
          pollAfterMs: 1_500,
          tier: 'instant',
        });
        return {
          attemptId: 'attempt-edge-fast',
          availability: 'unavailable',
          reason: 'not_found',
        };
      })
      .mockImplementationOnce(async (input) => {
        input.onPacingUpdate?.({
          closeJitterMs: 300,
          edgeEndsAt,
          pollAfterMs: 1_500,
          tier: 'instant',
        });
        return {
          attemptId: 'attempt-edge-fast',
          availability: 'unavailable',
          reason: 'not_found',
        };
      })
      .mockResolvedValueOnce({
        attemptId: 'attempt-edge-fast',
        availability: 'final',
        availableAt: edgeEndsAt,
        rank: 1,
        score: 5,
        totalQuestions: 5,
      });

    renderHook(() =>
      useQuizResultPolling({
        attemptId: 'attempt-edge-fast',
        backendMode: 'edge_rooms',
        enabled: true,
        eventId: 'evt-fast',
        expectedUserId: 'user-1',
        onResult,
      })
    );

    await waitFor(() => expect(fetchQuizResult).toHaveBeenCalledTimes(1));
    // Wakes at edgeEndsAt (4,000 ms) + 0.5 * 300 ms = 4,150 ms
    await act(async () => {
      await jest.advanceTimersByTimeAsync(4_150);
    });
    expect(fetchQuizResult).toHaveBeenCalledTimes(2);
    // Still materializing at ends_at + 150 ms -> retries after 1,500 ms (not 30,000 ms!)
    await act(async () => {
      await jest.advanceTimersByTimeAsync(1_500);
    });
    expect(fetchQuizResult).toHaveBeenCalledTimes(3);
    expect(onResult).toHaveBeenLastCalledWith(
      expect.objectContaining({ availability: 'final', rank: 1 })
    );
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
