import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  jest,
} from '@jest/globals';
import { act, render, screen } from '@testing-library/react-native';
import type { ComponentProps, ReactNode } from 'react';
import { AppState } from 'react-native';
import {
  isQuizInterstitialFlowActive,
  setQuizRewardedFlowActive,
} from '@/lib/quiz-fullscreen-ownership';
import {
  flushConsentGate,
  maybeShowQuizStartInterstitial,
  mockInterstitialLoad,
  mockInterstitialShow,
  mockListeners,
  mockTrackEvent,
  ORIGINAL_ENV,
  setAdsEnabled,
} from '@/lib/quiz-start-interstitial-test-harness';
import { QuizResultRoute } from './QuizResultRoute';
import type { createQuizStyles } from './QuizScreen.styles';

jest.mock('expo-router', () => ({ useIsFocused: () => true }));
jest.mock('./QuizResultsPanel', () => ({
  QuizResultsPanel: ({ adSlot }: { adSlot: ReactNode }) => adSlot,
}));
jest.mock('./QuizGameplayAdFooter', () => ({
  QuizGameplayAdFooter: ({ active }: { active: boolean }) => {
    const { Text } =
      jest.requireActual<typeof import('react-native')>('react-native');
    return active ? <Text>inline banner</Text> : null;
  },
}));

const props: ComponentProps<typeof QuizResultRoute> = {
  dismissRecovery: jest.fn(),
  events: [],
  expectedUserId: 'player',
  lifecycle: 'final',
  onReset: jest.fn(),
  onRetryRecovery: jest.fn(),
  result: null,
  styles: {} as ReturnType<typeof createQuizStyles>,
  terminalContext: {
    attemptId: 'attempt',
    eventId: 'event',
    contractVersion: 2,
  },
  v2Result: {
    attemptId: 'attempt',
    availability: 'final',
    availableAt: '2026-12-11T12:00:00Z',
    rank: 5,
    score: 1,
    totalQuestions: 2,
  },
};

const initialAppState = AppState.currentState;

describe('results fullscreen interstitial', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    AppState.currentState = 'active';
    setAdsEnabled('true');
  });

  afterEach(() => {
    setAdsEnabled(ORIGINAL_ENV);
    AppState.currentState = initialAppState;
    jest.restoreAllMocks();
    jest.useRealTimers();
  });

  it('shows a non-winner one noticed interstitial and restores the inline banner on close', async () => {
    const view = render(<QuizResultRoute {...props} />);
    await act(flushConsentGate);
    expect(mockInterstitialLoad).toHaveBeenCalledTimes(1);
    expect(screen.getByText('inline banner')).toBeTruthy();

    act(() => mockListeners.loaded?.[0]?.());
    expect(screen.getByTestId('quiz-ad-break-notice')).toBeTruthy();
    expect(screen.queryByText('inline banner')).toBeNull();
    expect(mockInterstitialShow).not.toHaveBeenCalled();

    await act(async () => {
      jest.advanceTimersByTime(1_500);
    });
    expect(mockInterstitialShow).toHaveBeenCalledTimes(1);
    expect(screen.queryByText('inline banner')).toBeNull();
    act(() => {
      mockListeners.paid?.[0]?.({ currency: 'USD', precision: 1, value: 12 });
      mockListeners.closed?.[0]?.();
    });
    expect(screen.getByText('inline banner')).toBeTruthy();
    expect(mockTrackEvent).toHaveBeenCalledWith('mobile_ad_impression', {
      format: 'interstitial',
      placement: 'quiz_post_results_interstitial',
    });
    expect(mockTrackEvent).toHaveBeenCalledWith('mobile_ad_paid', {
      currency: 'USD',
      format: 'interstitial',
      placement: 'quiz_post_results_interstitial',
      precision: '1',
      valueMicros: 12,
    });

    view.unmount();
    jest.advanceTimersByTime(30 * 60_000);
    render(<QuizResultRoute {...props} />);
    await act(flushConsentGate);
    expect(mockInterstitialLoad).toHaveBeenCalledTimes(1);
  });

  it('skips a prize winner', async () => {
    if (props.v2Result?.availability !== 'final') throw new Error('Fixture');
    render(
      <QuizResultRoute
        {...props}
        v2Result={{
          ...props.v2Result,
          rank: 1,
          prizeClaim: {
            awardId: 'award',
            cartPath: '/checkout',
            condition: null,
            productId: 'product',
            variantId: null,
            voucherToken: 'voucher',
          },
        }}
      />
    );
    await act(flushConsentGate);
    expect(mockInterstitialLoad).not.toHaveBeenCalled();
  });

  it('skips the first-place finisher when a prize claim is no longer available', async () => {
    if (props.v2Result?.availability !== 'final') throw new Error('Fixture');
    render(
      <QuizResultRoute {...props} v2Result={{ ...props.v2Result, rank: 1 }} />
    );
    await act(flushConsentGate);
    expect(mockInterstitialLoad).not.toHaveBeenCalled();
  });

  it.each([
    'event',
    'another-event',
  ])('skips after the pre-quiz interstitial for %s', async (eventId) => {
    const preQuiz = maybeShowQuizStartInterstitial({ eventId });
    await flushConsentGate();
    mockListeners.loaded?.[0]?.();
    await preQuiz;
    mockListeners.closed?.[0]?.();

    render(<QuizResultRoute {...props} />);
    await act(flushConsentGate);
    expect(mockInterstitialLoad).toHaveBeenCalledTimes(1);
  });

  it('skips while a rewarded flow owns fullscreen', async () => {
    setQuizRewardedFlowActive(true);
    render(<QuizResultRoute {...props} />);
    await act(flushConsentGate);
    expect(mockInterstitialLoad).not.toHaveBeenCalled();
  });

  it('skips while results are pending or the ads prewarm failed', async () => {
    const view = render(
      <QuizResultRoute
        {...props}
        lifecycle="pending_results"
        v2Result={{
          attemptId: 'attempt',
          availability: 'pending',
          availableAt: null,
        }}
      />
    );
    await act(flushConsentGate);
    expect(mockInterstitialLoad).not.toHaveBeenCalled();
    view.rerender(<QuizResultRoute {...props} adsPrewarmFailed />);
    await act(flushConsentGate);
    expect(mockInterstitialLoad).not.toHaveBeenCalled();
  });

  it('waits for foreground when final results arrive in the background', async () => {
    AppState.currentState = 'background';
    const listen = jest.spyOn(AppState, 'addEventListener');
    render(<QuizResultRoute {...props} />);
    await act(flushConsentGate);
    expect(mockInterstitialLoad).not.toHaveBeenCalled();

    AppState.currentState = 'active';
    await act(async () => {
      for (const [type, listener] of listen.mock.calls) {
        if (type === 'change') listener('active');
      }
      await flushConsentGate();
    });
    expect(mockInterstitialLoad).toHaveBeenCalledTimes(1);
  });

  it('releases the inline banner and fullscreen ownership on a native error after presenting', async () => {
    render(<QuizResultRoute {...props} />);
    await act(flushConsentGate);
    act(() => mockListeners.loaded?.[0]?.());
    expect(isQuizInterstitialFlowActive()).toBe(true);
    await act(async () => {
      jest.advanceTimersByTime(1_500);
    });
    expect(mockInterstitialShow).toHaveBeenCalledTimes(1);
    act(() => mockListeners.error?.[0]?.());
    expect(isQuizInterstitialFlowActive()).toBe(false);
    expect(screen.getByText('inline banner')).toBeTruthy();
  });

  it.each([
    true,
    false,
  ])('restores the banner after missing native close/error (show resolved: %s)', async (showResolves) => {
    if (!showResolves) {
      mockInterstitialShow.mockImplementationOnce(() => new Promise(() => {}));
    }
    render(<QuizResultRoute {...props} />);
    await act(flushConsentGate);
    act(() => mockListeners.loaded?.[0]?.());
    await act(async () => {
      jest.advanceTimersByTime(1_500);
    });

    expect(mockInterstitialShow).toHaveBeenCalledTimes(1);
    act(() => jest.advanceTimersByTime(5 * 60_000 - 1));
    expect(isQuizInterstitialFlowActive()).toBe(true);
    expect(screen.queryByText('inline banner')).toBeNull();
    await act(async () => {
      jest.advanceTimersByTime(1);
    });
    expect(isQuizInterstitialFlowActive()).toBe(false);
    expect(screen.getByText('inline banner')).toBeTruthy();
    expect(
      mockTrackEvent.mock.calls.some(
        ([event]) => event === 'mobile_ad_impression'
      )
    ).toBe(showResolves);

    jest.advanceTimersByTime(30 * 60_000);
    const next = maybeShowQuizStartInterstitial({ eventId: 'next-event' });
    await flushConsentGate();
    mockListeners.loaded?.[1]?.();
    await expect(next).resolves.toBe('shown');
    expect(isQuizInterstitialFlowActive()).toBe(true);
    mockListeners.closed?.[0]?.();
    mockListeners.error?.[0]?.();
    expect(isQuizInterstitialFlowActive()).toBe(true);
    mockListeners.closed?.[1]?.();
    expect(isQuizInterstitialFlowActive()).toBe(false);
  });

  it('restores the banner and skips presentation if the app leaves foreground during the notice', async () => {
    render(<QuizResultRoute {...props} />);
    await act(flushConsentGate);
    act(() => mockListeners.loaded?.[0]?.());
    AppState.currentState = 'background';
    await act(async () => {
      jest.advanceTimersByTime(1_500);
    });
    expect(mockInterstitialShow).not.toHaveBeenCalled();
    expect(screen.queryByTestId('quiz-ad-break-notice')).toBeNull();
    expect(screen.getByText('inline banner')).toBeTruthy();
  });
});
