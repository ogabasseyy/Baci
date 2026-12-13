import { beforeEach, describe, expect, it, jest } from '@jest/globals';
import { act, renderHook } from '@testing-library/react-native';
import { AppState } from 'react-native';
import {
  isQuizRewardedFlowActive,
  resetQuizFullscreenOwnershipForTests,
  setQuizInterstitialFlowActive,
} from '@/lib/quiz-fullscreen-ownership';
import { trackEvent } from '@/services/analytics-core';
import { fetchQuizBreakdown } from '@/services/quiz-breakdown';
import { QuizServiceError } from '@/services/quiz-types';
import { useQuizRewardedBreakdown } from './use-quiz-rewarded-breakdown';

const mockListeners = new Map<string, () => void>();
const mockLoad = jest.fn();
const mockShow = jest.fn<() => Promise<void>>();

let mockBlur: (() => void) | undefined;
const mockNavigation = {
  isFocused: jest.fn(() => true),
  addListener: (_event: 'blur', onBlur: () => void) => {
    mockBlur = onBlur;
    return () => {
      mockBlur = undefined;
    };
  },
};

jest.mock('expo-router', () => ({ useNavigation: () => mockNavigation }));

jest.mock('@/components/ads/rewarded-ad-module', () => ({
  resolveRewardedAdModule: () => ({
    AdEventType: { CLOSED: 'closed', ERROR: 'error' },
    RewardedAdEventType: { EARNED_REWARD: 'earned', LOADED: 'loaded' },
    RewardedAd: {
      createForAdRequest: () => ({
        addAdEventListener: (event: string, listener: () => void) => {
          mockListeners.set(event, listener);
          return () => mockListeners.delete(event);
        },
        load: mockLoad,
        show: mockShow,
      }),
    },
  }),
}));
jest.mock('@/config/quiz-mobile-ads', () => ({
  getQuizMobileAdsConfig: () => ({ enabled: true, rewardedUnitId: 'unit' }),
}));
jest.mock('@/hooks/use-quiz-mobile-ads', () => ({
  useQuizMobileAds: () => ({
    canRequestAds: true,
    enabled: true,
    initialized: true,
    rewardedUnitId: 'unit',
  }),
}));
jest.mock('@/stores/auth-store', () => ({
  useAuthStore: (selector: (state: object) => unknown) => selector({}),
}));
jest.mock('./is-rewarded-placement-enabled', () => ({
  isRewardedPlacementEnabled: () => true,
}));
jest.mock('@/services/quiz-breakdown', () => ({
  fetchQuizBreakdown: jest.fn(),
}));
jest.mock('@/services/analytics-core', () => ({ trackEvent: jest.fn() }));

const input = {
  attemptId: 'attempt',
  eventId: 'event',
  expectedUserId: 'user',
};
const breakdown = [
  {
    questionText: 'What is 4 + 4?',
    selectedOptionLabel: '8',
    correctOptionLabel: '8',
    isCorrect: true,
  },
];

describe('useQuizRewardedBreakdown', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    AppState.currentState = 'active';
    mockNavigation.isFocused.mockReturnValue(true);
    mockListeners.clear();
    resetQuizFullscreenOwnershipForTests();
    mockShow.mockResolvedValue(undefined);
    jest.mocked(fetchQuizBreakdown).mockResolvedValue(breakdown);
  });

  it('withholds the offer when the server reports no breakdown', async () => {
    jest
      .mocked(fetchQuizBreakdown)
      .mockRejectedValue(new QuizServiceError('Unavailable', 'not_found', 404));
    const { result } = renderHook(() => useQuizRewardedBreakdown(input));
    expect(fetchQuizBreakdown).not.toHaveBeenCalled();
    await act(async () => result.current.loadBreakdown());
    expect(result.current.fetchStatus).toBe('unavailable');
    expect(result.current.canWatchAd).toBe(false);
    act(result.current.watchAd);
    expect(mockLoad).not.toHaveBeenCalled();
  });

  it('holds an early dismissal locked and ignores its reward after the grace period', async () => {
    jest.useFakeTimers();
    try {
      const { result } = renderHook(() => useQuizRewardedBreakdown(input));
      expect(fetchQuizBreakdown).not.toHaveBeenCalled();
      expect(result.current.canWatchAd).toBe(false);
      await act(async () => result.current.loadBreakdown());
      expect(result.current.canWatchAd).toBe(true);
      expect(result.current.breakdown).toBeNull();

      act(result.current.watchAd);
      act(() => mockListeners.get('loaded')?.());
      const staleEarned = mockListeners.get('earned');
      act(() => mockListeners.get('closed')?.());
      expect(isQuizRewardedFlowActive()).toBe(false);
      expect(result.current.breakdown).toBeNull();
      act(result.current.watchAd);
      expect(mockLoad).toHaveBeenCalledTimes(1);

      act(() => jest.advanceTimersByTime(1_500));
      act(result.current.watchAd);
      act(() => mockListeners.get('loaded')?.());
      act(() => staleEarned?.());
      expect(result.current.breakdown).toBeNull();
      expect(isQuizRewardedFlowActive()).toBe(true);
      act(() => mockListeners.get('earned')?.());
      expect(result.current.breakdown).toEqual(breakdown);
      expect(isQuizRewardedFlowActive()).toBe(true);
      act(() => mockListeners.get('closed')?.());
      expect(isQuizRewardedFlowActive()).toBe(false);
      expect(fetchQuizBreakdown).toHaveBeenCalledTimes(1);
    } finally {
      jest.useRealTimers();
    }
  });

  it('accepts a mediated reward after close exactly once', async () => {
    const { result } = renderHook(() => useQuizRewardedBreakdown(input));
    await act(async () => result.current.loadBreakdown());
    act(result.current.watchAd);
    act(() => mockListeners.get('loaded')?.());
    const onEarned = mockListeners.get('earned');
    act(() => mockListeners.get('closed')?.());
    expect(isQuizRewardedFlowActive()).toBe(false);
    expect(result.current.breakdown).toBeNull();

    act(() => {
      onEarned?.();
      onEarned?.();
    });
    expect(result.current.breakdown).toEqual(breakdown);
    expect(trackEvent).toHaveBeenCalledWith(
      'quiz_rewarded_breakdown_earned',
      expect.objectContaining({ eventId: 'event' })
    );
    expect(
      jest
        .mocked(trackEvent)
        .mock.calls.filter(
          ([name]) => name === 'quiz_rewarded_breakdown_earned'
        )
    ).toHaveLength(1);
  });

  it('defers to the interstitial and releases ownership on a retryable error', async () => {
    const { result } = renderHook(() => useQuizRewardedBreakdown(input));
    await act(async () => result.current.loadBreakdown());
    setQuizInterstitialFlowActive(true);
    act(result.current.watchAd);
    expect(mockLoad).not.toHaveBeenCalled();
    setQuizInterstitialFlowActive(false);

    act(result.current.watchAd);
    act(() => mockListeners.get('error')?.());
    expect(result.current.adFailed).toBe(true);
    expect(isQuizRewardedFlowActive()).toBe(false);
    expect(fetchQuizBreakdown).toHaveBeenCalledTimes(1);
  });

  it('retains native fullscreen ownership on unmount until the ad closes', async () => {
    const { result, unmount } = renderHook(() =>
      useQuizRewardedBreakdown(input)
    );
    await act(async () => result.current.loadBreakdown());
    act(result.current.watchAd);
    act(() => mockListeners.get('loaded')?.());
    unmount();
    expect(isQuizRewardedFlowActive()).toBe(true);
    await act(async () => mockListeners.get('earned')?.());
    expect(fetchQuizBreakdown).toHaveBeenCalledTimes(1);
    act(() => mockListeners.get('closed')?.());
    expect(isQuizRewardedFlowActive()).toBe(false);
  });

  it('times out an unanswered ad load and ignores its late callbacks', async () => {
    jest.useFakeTimers();
    try {
      const { result } = renderHook(() => useQuizRewardedBreakdown(input));
      await act(async () => result.current.loadBreakdown());
      act(result.current.watchAd);
      const onLoaded = mockListeners.get('loaded');
      const onEarned = mockListeners.get('earned');
      expect(onLoaded).toBeDefined();
      act(() => jest.advanceTimersByTime(30_000));
      act(() => {
        onLoaded?.();
        onEarned?.();
      });
      expect(result.current.adFailed).toBe(true);
      expect(isQuizRewardedFlowActive()).toBe(false);
      expect(mockShow).not.toHaveBeenCalled();
      expect(fetchQuizBreakdown).toHaveBeenCalledTimes(1);
    } finally {
      jest.useRealTimers();
    }
  });

  it('abandons a pending ad on navigation blur and ignores its late load', async () => {
    const { result } = renderHook(() => useQuizRewardedBreakdown(input));
    await act(async () => result.current.loadBreakdown());
    act(result.current.watchAd);
    const onLoaded = mockListeners.get('loaded');
    expect(onLoaded).toBeDefined();

    mockNavigation.isFocused.mockReturnValue(false);
    act(() => mockBlur?.());
    expect(isQuizRewardedFlowActive()).toBe(false);
    expect(result.current.isWatching).toBe(false);
    act(() => onLoaded?.());
    act(result.current.watchAd);
    expect(mockShow).not.toHaveBeenCalled();
    expect(mockLoad).toHaveBeenCalledTimes(1);
  });

  it('does not start a breakdown fetch when the screen is covered', async () => {
    const { result } = renderHook(() => useQuizRewardedBreakdown(input));
    mockNavigation.isFocused.mockReturnValue(false);
    await act(async () => result.current.loadBreakdown());
    expect(fetchQuizBreakdown).not.toHaveBeenCalled();
  });

  it('retries a failed answer retrieval before offering an ad', async () => {
    jest.mocked(fetchQuizBreakdown).mockRejectedValueOnce(new Error('offline'));
    const { result } = renderHook(() => useQuizRewardedBreakdown(input));
    await act(async () => result.current.loadBreakdown());
    expect(result.current.fetchStatus).toBe('failed');
    expect(result.current.canWatchAd).toBe(false);

    await act(async () => result.current.loadBreakdown());
    expect(result.current.canWatchAd).toBe(true);
    expect(result.current.breakdown).toBeNull();
    expect(mockLoad).not.toHaveBeenCalled();
  });
});
