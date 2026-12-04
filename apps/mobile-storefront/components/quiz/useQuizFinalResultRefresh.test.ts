import { act, renderHook, waitFor } from '@testing-library/react-native';
import { fetchQuizResult } from '@/services/quiz-results';
import type { QuizV2Result } from '@/services/quiz-types';
import { useQuizFinalResultRefresh } from './useQuizFinalResultRefresh';

let mockFocused = false;

jest.mock('expo-router', () => ({
  useIsFocused: jest.fn(() => mockFocused),
}));
jest.mock('@/services/quiz-results', () => ({
  fetchQuizResult: jest.fn(),
}));

const finalResult: QuizV2Result = {
  attemptId: 'attempt-1',
  availability: 'final',
  availableAt: '2026-08-17T10:00:00.000Z',
  rank: 1,
  score: 10,
  totalQuestions: 10,
};

describe('useQuizFinalResultRefresh', () => {
  afterEach(() => {
    mockFocused = false;
    jest.clearAllMocks();
  });

  it('refreshes the final result when returning from checkout', async () => {
    jest.mocked(fetchQuizResult).mockResolvedValue(finalResult);
    const onResult = jest.fn<void, [QuizV2Result]>();

    const { rerender } = renderHook(
      ({ tick }: { tick: number }) => {
        void tick;
        return useQuizFinalResultRefresh({
          attemptId: 'attempt-1',
          enabled: true,
          eventId: 'event-1',
          expectedUserId: 'user-1',
          getCurrentUserId: () => 'user-1',
          onResult,
        });
      },
      { initialProps: { tick: 0 } }
    );

    mockFocused = true;
    act(() => rerender({ tick: 1 }));
    await waitFor(() => expect(fetchQuizResult).toHaveBeenCalledTimes(0));

    mockFocused = false;
    act(() => rerender({ tick: 2 }));
    mockFocused = true;
    act(() => rerender({ tick: 3 }));

    await waitFor(() => expect(fetchQuizResult).toHaveBeenCalledTimes(1));
    expect(fetchQuizResult).toHaveBeenCalledWith({
      attemptId: 'attempt-1',
      eventId: 'event-1',
      expectedUserId: 'user-1',
    });
    await waitFor(() => expect(onResult).toHaveBeenCalledWith(finalResult));
  });

  it('does not apply a result that is still pending after focus returns', async () => {
    jest.mocked(fetchQuizResult).mockResolvedValue({
      ...finalResult,
      availability: 'pending',
    });
    const onResult = jest.fn<void, [QuizV2Result]>();
    const { rerender } = renderHook(
      ({ tick }: { tick: number }) => {
        void tick;
        return useQuizFinalResultRefresh({
          attemptId: 'attempt-1',
          enabled: true,
          eventId: 'event-1',
          expectedUserId: 'user-1',
          getCurrentUserId: () => 'user-1',
          onResult,
        });
      },
      { initialProps: { tick: 0 } }
    );

    mockFocused = true;
    act(() => rerender({ tick: 1 }));
    mockFocused = false;
    act(() => rerender({ tick: 2 }));
    mockFocused = true;
    act(() => rerender({ tick: 3 }));

    await waitFor(() => expect(fetchQuizResult).toHaveBeenCalledTimes(1));
    await act(async () => {
      await Promise.resolve();
    });
    expect(onResult).not.toHaveBeenCalled();
  });

  function refocusResult(getCurrentUserId = () => 'user-1') {
    const onResult = jest.fn<void, [QuizV2Result]>();
    mockFocused = true;
    const { rerender } = renderHook(() =>
      useQuizFinalResultRefresh({
        attemptId: 'attempt-1',
        enabled: true,
        eventId: 'event-1',
        expectedUserId: 'user-1',
        getCurrentUserId,
        onResult,
      })
    );
    mockFocused = false;
    act(() => rerender(undefined));
    mockFocused = true;
    act(() => rerender(undefined));
    return onResult;
  }

  it('discards a refresh that resolves after the current account changes', async () => {
    let resolveRefresh!: (result: QuizV2Result) => void;
    let currentUserId = 'user-1';
    jest.mocked(fetchQuizResult).mockReturnValueOnce(
      new Promise((resolve) => {
        resolveRefresh = resolve;
      })
    );
    const onResult = refocusResult(() => currentUserId);

    expect(fetchQuizResult).toHaveBeenCalledTimes(1);
    currentUserId = 'user-2';
    await act(async () => {
      resolveRefresh(finalResult);
    });

    expect(onResult).not.toHaveBeenCalled();
  });

  it('preserves the final checkout result across a provisional lookup miss', async () => {
    jest.mocked(fetchQuizResult).mockResolvedValueOnce({
      attemptId: 'attempt-1',
      availability: 'unavailable',
      reason: 'not_found',
    });
    const onResult = refocusResult();

    await act(async () => {
      await Promise.resolve();
    });

    expect(fetchQuizResult).toHaveBeenCalledTimes(1);
    expect(onResult).not.toHaveBeenCalled();
  });

  it('applies an authoritative cancellation after checkout', async () => {
    const cancelled = {
      attemptId: 'attempt-1',
      availability: 'unavailable',
      reason: 'event_cancelled',
    } as const;
    jest.mocked(fetchQuizResult).mockResolvedValueOnce(cancelled);
    const onResult = refocusResult();

    await waitFor(() => expect(onResult).toHaveBeenCalledWith(cancelled));
  });

  it('ignores a failed refresh after focus returns', async () => {
    jest.mocked(fetchQuizResult).mockRejectedValue(new Error('offline'));
    const onResult = jest.fn<void, [QuizV2Result]>();
    const { rerender } = renderHook(
      ({ tick }: { tick: number }) => {
        void tick;
        return useQuizFinalResultRefresh({
          attemptId: 'attempt-1',
          enabled: true,
          eventId: 'event-1',
          expectedUserId: 'user-1',
          getCurrentUserId: () => 'user-1',
          onResult,
        });
      },
      { initialProps: { tick: 0 } }
    );

    mockFocused = true;
    act(() => rerender({ tick: 1 }));
    mockFocused = false;
    act(() => rerender({ tick: 2 }));
    mockFocused = true;
    act(() => rerender({ tick: 3 }));

    await waitFor(() => expect(fetchQuizResult).toHaveBeenCalledTimes(1));
    await act(async () => {
      await Promise.resolve();
    });
    expect(onResult).not.toHaveBeenCalled();
  });
});
