import { act, renderHook } from '@testing-library/react-native';
import { fetchQuizLeaderboard } from '@/services/quiz-leaderboard';
import { fetchQuizLiveLeaderboard } from '@/services/quiz-live-leaderboard';
import { QuizServiceError } from '@/services/quiz-types';
import { useQuizResultsLeaderboard } from './use-quiz-results-leaderboard';

jest.mock('@/services/quiz-leaderboard', () => ({
  fetchQuizLeaderboard: jest.fn(),
}));
jest.mock('@/services/quiz-live-leaderboard', () => ({
  fetchQuizLiveLeaderboard: jest.fn(),
}));

describe('useQuizResultsLeaderboard', () => {
  afterEach(() => {
    jest.clearAllMocks();
    jest.restoreAllMocks();
    jest.useRealTimers();
  });

  describe('refresh timing', () => {
    const liveBoard = {
      currentPlayer: null,
      entries: [],
      participantCount: 3,
      status: 'live' as const,
    };
    const renderLive = () =>
      renderHook(() =>
        useQuizResultsLeaderboard({
          enabled: true,
          eventHasEnded: false,
          eventId: 'event-1',
          expectedUserId: 'user-1',
          lifecycle: 'pending_results',
        })
      );
    const liveCalls = () =>
      jest.mocked(fetchQuizLiveLeaderboard).mock.calls.length;
    const sessionPending = () =>
      new QuizServiceError('Session pending', 'unauthorized', 401);
    const advance = async (ms: number) => {
      await act(async () => {
        await jest.advanceTimersByTimeAsync(ms);
      });
    };

    it('refreshes at the 10 s base interval when the spread is centred', async () => {
      jest.useFakeTimers();
      jest.spyOn(Math, 'random').mockReturnValue(0.5);
      jest.mocked(fetchQuizLiveLeaderboard).mockResolvedValue(liveBoard);
      renderLive();

      await advance(0);
      expect(liveCalls()).toBe(1);
      await advance(9_999);
      expect(liveCalls()).toBe(1);
      await advance(1);
      expect(liveCalls()).toBe(2);
    });

    it('adopts server pollAfterMs hints and ratchets upward immediately on spikes', async () => {
      jest.useFakeTimers();
      jest.spyOn(Math, 'random').mockReturnValue(0.5);
      let nextPollHint = 2_500;
      jest
        .mocked(fetchQuizLiveLeaderboard)
        .mockImplementation(async (input) => {
          input.onPacingHints?.({
            closeJitterMs: 250,
            pollAfterMs: nextPollHint,
            tier: 'instant',
          });
          return liveBoard;
        });

      renderLive();
      await advance(0);
      expect(liveCalls()).toBe(1);
      await advance(2_499);
      expect(liveCalls()).toBe(1);
      // Audience spikes from small (2.5 s) -> scaled (8 s) on the second poll
      nextPollHint = 8_000;
      await advance(1);
      expect(liveCalls()).toBe(2);
      await advance(7_999);
      expect(liveCalls()).toBe(2);
      await advance(1);
      expect(liveCalls()).toBe(3);
    });

    it('preserves the 15 s overload ratchet when the first server hint arrives after a 503', async () => {
      jest.useFakeTimers();
      jest.spyOn(Math, 'random').mockReturnValue(0.5);
      jest
        .mocked(fetchQuizLiveLeaderboard)
        .mockRejectedValueOnce(new QuizServiceError('busy', 'overloaded', 503))
        .mockImplementationOnce(async (input) => {
          input.onPacingHints?.({
            closeJitterMs: 250,
            pollAfterMs: 2_500,
            tier: 'instant',
          });
          return liveBoard;
        })
        .mockResolvedValue(liveBoard);

      renderLive();
      await advance(0);
      expect(liveCalls()).toBe(1);
      // 1st overload waits at least 15 s
      await advance(15_000);
      expect(liveCalls()).toBe(2);
      // First hint (2.5 s) arrives after overload: ratchet stays at 15 s
      await advance(14_999);
      expect(liveCalls()).toBe(2);
      await advance(1);
      expect(liveCalls()).toBe(3);
    });

    it('re-polls quickly (1.2 s) when awaitingSelfEntry is true and returns to 10 s once synced', async () => {
      jest.useFakeTimers();
      jest.spyOn(Math, 'random').mockReturnValue(0.5);
      jest
        .mocked(fetchQuizLiveLeaderboard)
        .mockResolvedValueOnce({
          currentPlayer: null,
          entries: [],
          participantCount: 0,
          status: 'live',
        })
        .mockResolvedValue({
          currentPlayer: {
            displayName: 'Bassey',
            isCurrentCustomer: true,
            rank: 1,
            score: 5,
            status: 'submitted',
            submittedAt: '2026-12-08T20:32:18.000Z',
            totalTimeSeconds: 29.09,
          },
          entries: [],
          participantCount: 1,
          status: 'live',
        });

      renderHook(() =>
        useQuizResultsLeaderboard({
          awaitingSelfEntry: true,
          enabled: true,
          eventHasEnded: false,
          eventId: 'event-1',
          expectedUserId: 'user-1',
          lifecycle: 'pending_results',
        })
      );

      await advance(0);
      expect(liveCalls()).toBe(1);
      await advance(1_199);
      expect(liveCalls()).toBe(1);
      await advance(1);
      expect(liveCalls()).toBe(2);
      // Once currentPlayer arrives, steady polling resumes at 10 s.
      await advance(9_999);
      expect(liveCalls()).toBe(2);
      await advance(1);
      expect(liveCalls()).toBe(3);
    });

    it.each([
      ['large room (> 1,000)', 2_500],
      ['unknown count (null)', null],
    ])('uses the 2.5 s scaled self-sync interval for %s and stops syncing after 3 fast polls', async (_label, count) => {
      jest.useFakeTimers();
      jest.spyOn(Math, 'random').mockReturnValue(0.5);
      jest.mocked(fetchQuizLiveLeaderboard).mockResolvedValue({
        currentPlayer: null,
        entries: [],
        participantCount: count,
        status: 'live',
      });

      const { result } = renderHook(() =>
        useQuizResultsLeaderboard({
          awaitingSelfEntry: true,
          enabled: true,
          eventHasEnded: false,
          eventId: 'event-1',
          expectedUserId: 'user-1',
          lifecycle: 'pending_results',
        })
      );

      await advance(0);
      expect(liveCalls()).toBe(1);
      expect(result.current.isSelfSyncing).toBe(true);
      // 3 fast polls at 2.5 s each
      for (let i = 1; i <= 3; i += 1) {
        await advance(2_499);
        expect(liveCalls()).toBe(i);
        await advance(1);
        expect(liveCalls()).toBe(i + 1);
      }
      // After 3 fast polls without self entry, isSelfSyncing clears and steady 10 s polling resumes
      expect(result.current.isSelfSyncing).toBe(false);
      await advance(9_999);
      expect(liveCalls()).toBe(4);
      await advance(1);
      expect(liveCalls()).toBe(5);
    });

    it('spreads the live refresh between 8 s and 12 s', async () => {
      jest.useFakeTimers();
      const random = jest.spyOn(Math, 'random').mockReturnValue(0);
      jest.mocked(fetchQuizLiveLeaderboard).mockResolvedValue(liveBoard);
      renderLive();

      await advance(0);
      await advance(7_999);
      expect(liveCalls()).toBe(1);
      // The second refresh schedules the third as soon as it resolves, so the
      // upper bound has to be in place before that refresh fires.
      random.mockReturnValue(1);
      await advance(1);
      expect(liveCalls()).toBe(2);

      await advance(11_999);
      expect(liveCalls()).toBe(2);
      await advance(1);
      expect(liveCalls()).toBe(3);
    });

    it('backs off exponentially on repeated server errors and resets on success', async () => {
      jest.useFakeTimers();
      jest.spyOn(Math, 'random').mockReturnValue(0.5);
      jest
        .mocked(fetchQuizLiveLeaderboard)
        .mockRejectedValueOnce(new QuizServiceError('boom', 'server', 500))
        .mockRejectedValueOnce(new QuizServiceError('boom', 'server', 500))
        .mockRejectedValueOnce(new QuizServiceError('boom', 'server', 500))
        .mockResolvedValue(liveBoard);
      renderLive();

      await advance(0);
      expect(liveCalls()).toBe(1);
      // 1st failure: 10 s.
      await advance(9_999);
      expect(liveCalls()).toBe(1);
      await advance(1);
      expect(liveCalls()).toBe(2);
      // 2nd failure: 20 s.
      await advance(19_999);
      expect(liveCalls()).toBe(2);
      await advance(1);
      expect(liveCalls()).toBe(3);
      // 3rd failure: 40 s.
      await advance(39_999);
      expect(liveCalls()).toBe(3);
      await advance(1);
      expect(liveCalls()).toBe(4);
      // Success resets to the 10 s base interval.
      await advance(10_000);
      expect(liveCalls()).toBe(5);
    });

    it('caps the failure backoff at 60 s', async () => {
      jest.useFakeTimers();
      jest.spyOn(Math, 'random').mockReturnValue(0.5);
      jest
        .mocked(fetchQuizLiveLeaderboard)
        .mockRejectedValue(new QuizServiceError('boom', 'server', 500));
      renderLive();

      // Delays: 10, 20, 40, then capped at 60, 60.
      await advance(0);
      await advance(10_000 + 20_000 + 40_000);
      expect(liveCalls()).toBe(4);
      await advance(59_999);
      expect(liveCalls()).toBe(4);
      await advance(1);
      expect(liveCalls()).toBe(5);
      await advance(60_000);
      expect(liveCalls()).toBe(6);
    });

    it.each([
      429, 503,
    ])('never retries sooner than 15 s after a %i', async (status) => {
      jest.useFakeTimers();
      // Lowest spread: the 10 s base would otherwise retry after 8 s.
      jest.spyOn(Math, 'random').mockReturnValue(0);
      jest
        .mocked(fetchQuizLiveLeaderboard)
        .mockRejectedValueOnce(
          new QuizServiceError('busy', 'overloaded', status)
        )
        .mockResolvedValue(liveBoard);
      renderLive();

      await advance(0);
      await advance(14_999);
      expect(liveCalls()).toBe(1);
      await advance(1);
      expect(liveCalls()).toBe(2);
    });

    it('spreads the retry after a temporary 401 instead of a fixed 5 s', async () => {
      jest.useFakeTimers();
      const random = jest.spyOn(Math, 'random').mockReturnValue(0);
      jest
        .mocked(fetchQuizLiveLeaderboard)
        .mockRejectedValueOnce(sessionPending())
        .mockRejectedValueOnce(sessionPending())
        .mockResolvedValue(liveBoard);
      renderLive();

      // 1st 401: 5 s at the lowest spread is 4 s.
      await advance(0);
      await advance(3_999);
      expect(liveCalls()).toBe(1);
      // The retry schedules the next one as soon as it fails, so the upper
      // bound has to be in place before that retry fires.
      random.mockReturnValue(1);
      await advance(1);
      expect(liveCalls()).toBe(2);
      // 2nd 401: 10 s at the highest spread is 12 s.
      await advance(11_999);
      expect(liveCalls()).toBe(2);
      await advance(1);
      expect(liveCalls()).toBe(3);
    });

    it('does not let 401s lengthen the backoff of a later server error', async () => {
      jest.useFakeTimers();
      jest.spyOn(Math, 'random').mockReturnValue(0.5);
      jest
        .mocked(fetchQuizLiveLeaderboard)
        .mockRejectedValueOnce(sessionPending())
        .mockRejectedValueOnce(sessionPending())
        .mockRejectedValueOnce(new QuizServiceError('boom', 'server', 500))
        .mockResolvedValue(liveBoard);
      renderLive();

      // Two 401s: retries after 5 s, then 10 s.
      await advance(0);
      await advance(5_000 + 10_000);
      expect(liveCalls()).toBe(3);
      // The first server error waits its own 10 s, not 40 s.
      await advance(9_999);
      expect(liveCalls()).toBe(3);
      await advance(1);
      expect(liveCalls()).toBe(4);
    });

    it('spreads and backs off the final-board retry', async () => {
      jest.useFakeTimers();
      jest.spyOn(Math, 'random').mockReturnValue(0.5);
      jest
        .mocked(fetchQuizLeaderboard)
        .mockRejectedValue(new Error('not published'));
      renderHook(() =>
        useQuizResultsLeaderboard({
          enabled: true,
          eventHasEnded: true,
          eventId: 'event-1',
          expectedUserId: 'user-1',
          lifecycle: 'pending_results',
        })
      );
      const finalCalls = () =>
        jest.mocked(fetchQuizLeaderboard).mock.calls.length;

      await advance(0);
      expect(finalCalls()).toBe(1);
      await advance(10_000);
      expect(finalCalls()).toBe(2);
      await advance(19_999);
      expect(finalCalls()).toBe(2);
      await advance(1);
      expect(finalCalls()).toBe(3);
    });
  });
});
