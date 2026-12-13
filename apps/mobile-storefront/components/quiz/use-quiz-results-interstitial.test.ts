import { afterEach, beforeEach, expect, it, jest } from '@jest/globals';
import { act, renderHook } from '@testing-library/react-native';
import { AppState } from 'react-native';
import {
  flushConsentGate,
  mockInterstitialLoad,
  mockInterstitialShow,
  mockListeners,
  ORIGINAL_ENV,
  setAdsEnabled,
} from '@/lib/quiz-start-interstitial-test-harness';
import { QUIZ_AD_BREAK_NOTICE_MS } from './quiz-ad-break-notice-constants';
import { useQuizResultsInterstitial } from './use-quiz-results-interstitial';

jest.mock('expo-router', () => ({ useIsFocused: () => true }));

const initialAppState = AppState.currentState;

beforeEach(() => {
  jest.useFakeTimers();
  AppState.currentState = 'active';
  setAdsEnabled('true');
});

afterEach(() => {
  AppState.currentState = initialAppState;
  setAdsEnabled(ORIGINAL_ENV);
  jest.useRealTimers();
});

it('skips requesting the ad when the current account no longer owns the result', async () => {
  const { result } = renderHook(() =>
    useQuizResultsInterstitial({
      eventId: 'event',
      eligible: true,
      expectedUserId: 'original-user',
      getCurrentUserId: () => 'different-user',
    })
  );

  await act(flushConsentGate);

  expect(mockInterstitialLoad).not.toHaveBeenCalled();
  expect(result.current).toBe(false);
});

it('clears the notice and skips presentation if the account changes during the notice', async () => {
  const getCurrentUserId = jest.fn(() => 'original-user');
  const { result } = renderHook(() =>
    useQuizResultsInterstitial({
      eventId: 'event',
      eligible: true,
      expectedUserId: 'original-user',
      getCurrentUserId,
    })
  );
  await act(flushConsentGate);
  act(() => mockListeners.loaded?.[0]?.());
  expect(result.current).toBe(true);

  getCurrentUserId.mockReturnValue('different-user');
  await act(async () => {
    jest.advanceTimersByTime(QUIZ_AD_BREAK_NOTICE_MS);
  });

  expect(mockInterstitialShow).not.toHaveBeenCalled();
  expect(result.current).toBe(false);
});
