import { describe, expect, it, jest } from '@jest/globals';
import { act, renderHook } from '@testing-library/react-native';
import type { MutableRefObject } from 'react';
import type { AppStateStatus } from 'react-native';
import { maybeShowQuizStartInterstitial } from '@/lib/quiz-start-interstitial';
import type { QuizEvent } from '@/services/quiz-types';
import { QUIZ_AD_BREAK_NOTICE_MS } from './quiz-ad-break-notice-constants';
import { useQuizStartInterstitialRequest } from './use-quiz-start-interstitial-request';

jest.mock('@/lib/quiz-start-interstitial', () => ({
  maybeShowQuizStartInterstitial: jest.fn(async () => 'skipped'),
}));

const mockMaybeShowQuizStartInterstitial = jest.mocked(
  maybeShowQuizStartInterstitial
);

function ref<T>(current: T): MutableRefObject<T> {
  return { current };
}

type InterstitialOptions = NonNullable<
  Parameters<typeof maybeShowQuizStartInterstitial>[0]
>;

function setup(getRemainingSeconds = 60) {
  mockMaybeShowQuizStartInterstitial.mockClear();
  return setupWithoutClear(getRemainingSeconds);
}

// For tests that queue a one-off helper result before rendering.
function setupWithoutClear(getRemainingSeconds = 60) {
  const refs = {
    appStateRef: ref<AppStateStatus>('active'),
    eventId: 'event-1',
    getRemainingSeconds: jest.fn(() => getRemainingSeconds),
    isFullscreenAdActiveRef: ref(false),
    isStartBlockedRef: ref(false),
    onStartRef: ref(jest.fn()),
    pendingStartRef: ref<QuizEvent | null>(null),
    setIsAdBreakNoticeVisible: jest.fn(),
    setIsFullscreenAdActive: jest.fn(),
    startedRef: ref(false),
    stoppedRef: ref(false),
    suspendedRef: ref(false),
  };
  const utils = renderHook(() => useQuizStartInterstitialRequest({ ...refs }));
  const options = () =>
    mockMaybeShowQuizStartInterstitial.mock.calls.at(-1)?.[0] as
      | InterstitialOptions
      | undefined;
  return { ...utils, options, refs };
}

async function flushPromises(): Promise<void> {
  await act(async () => {
    for (let flush = 0; flush < 10; flush += 1) {
      await Promise.resolve();
    }
  });
}

describe('useQuizStartInterstitialRequest', () => {
  it('requests the interstitial when more than 30 seconds remain', () => {
    const { options } = setup(60);

    expect(mockMaybeShowQuizStartInterstitial).toHaveBeenCalledTimes(1);
    expect(options()?.eventId).toBe('event-1');
  });

  it.each([
    30, 25,
  ])('skips the request when only %s seconds remain', (remaining) => {
    setup(remaining);

    expect(mockMaybeShowQuizStartInterstitial).not.toHaveBeenCalled();
  });

  it('cancels presentation after live play starts or the lobby stops', () => {
    const { options, refs } = setup();

    expect(options()?.isCancelled?.()).toBe(false);
    refs.startedRef.current = true;
    expect(options()?.isCancelled?.()).toBe(true);
    refs.startedRef.current = false;
    refs.stoppedRef.current = true;
    expect(options()?.isCancelled?.()).toBe(true);
  });

  it('cancels presentation while suspended or the app is inactive', () => {
    const { options, refs } = setup();

    refs.suspendedRef.current = true;
    expect(options()?.isCancelled?.()).toBe(true);
    refs.suspendedRef.current = false;
    refs.appStateRef.current = 'background';
    expect(options()?.isCancelled?.()).toBe(true);
    refs.appStateRef.current = 'inactive';
    expect(options()?.isCancelled?.()).toBe(true);
    refs.appStateRef.current = 'active';
    expect(options()?.isCancelled?.()).toBe(false);
  });

  it('cancels presentation once the countdown reaches the safety margin', () => {
    const { options, refs } = setup();
    refs.getRemainingSeconds.mockReturnValue(30);

    expect(options()?.isCancelled?.()).toBe(true);
  });

  it('claims ownership synchronously when presentation begins', () => {
    const { options, refs } = setup();

    act(() => {
      options()?.onPresenting?.();
    });

    expect(refs.isFullscreenAdActiveRef.current).toBe(true);
    expect(refs.setIsFullscreenAdActive).toHaveBeenCalledWith(true);
  });

  it('releases ownership and flushes a held start when the ad closes', () => {
    const { options, refs } = setup();
    refs.isFullscreenAdActiveRef.current = true;
    refs.pendingStartRef.current = { id: 'event-1' } as QuizEvent;

    act(() => {
      options()?.onClosed?.();
    });

    expect(refs.isFullscreenAdActiveRef.current).toBe(false);
    expect(refs.setIsFullscreenAdActive).toHaveBeenCalledWith(false);
    expect(refs.onStartRef.current).toHaveBeenCalledWith('event-1', true);
    expect(refs.pendingStartRef.current).toBeNull();
    expect(refs.startedRef.current).toBe(true);
  });

  it('retains a held start when the ad closes while covered', () => {
    const { options, refs } = setup();
    refs.pendingStartRef.current = { id: 'event-1' } as QuizEvent;
    refs.isStartBlockedRef.current = true;

    act(() => {
      options()?.onClosed?.();
    });

    expect(refs.pendingStartRef.current).not.toBeNull();
    expect(refs.onStartRef.current).not.toHaveBeenCalled();
  });

  it('claims ownership when the helper resolves shown', async () => {
    mockMaybeShowQuizStartInterstitial.mockResolvedValueOnce('shown');
    const { refs } = setup();
    await flushPromises();

    expect(refs.isFullscreenAdActiveRef.current).toBe(true);
    expect(refs.setIsFullscreenAdActive).toHaveBeenCalledWith(true);
  });

  it('releases a synchronously claimed withhold when presentation fails', async () => {
    mockMaybeShowQuizStartInterstitial.mockResolvedValueOnce('skipped');
    const { options, refs } = setup();
    act(() => {
      options()?.onPresenting?.();
    });
    refs.pendingStartRef.current = { id: 'event-1' } as QuizEvent;
    await flushPromises();

    // No CLOSED arrives for a failed presentation, so the failure path
    // both releases ownership and flushes the held boundary.
    expect(refs.isFullscreenAdActiveRef.current).toBe(false);
    expect(refs.onStartRef.current).toHaveBeenCalledWith('event-1', true);
  });

  it('ignores late callbacks after unmount', async () => {
    const { options, refs, unmount } = setup();
    unmount();

    expect(options()?.isCancelled?.()).toBe(true);
    act(() => {
      options()?.onClosed?.();
      options()?.onPresenting?.();
    });
    await flushPromises();

    expect(refs.isFullscreenAdActiveRef.current).toBe(false);
    expect(refs.setIsFullscreenAdActive).not.toHaveBeenCalled();
  });

  describe('ad break notice', () => {
    it('covers the room for the notice time before the ad may present', async () => {
      jest.useFakeTimers();
      // The request stays in flight while the notice is up.
      mockMaybeShowQuizStartInterstitial.mockReturnValueOnce(
        new Promise<'shown' | 'skipped'>(() => undefined)
      );
      const { options, refs } = setupWithoutClear();
      const settled = jest.fn();

      let notice: Promise<void> | undefined;
      act(() => {
        notice = options()?.beforePresent?.();
      });
      void notice?.then(settled);
      expect(refs.setIsAdBreakNoticeVisible).toHaveBeenLastCalledWith(true);

      await act(async () => {
        jest.advanceTimersByTime(QUIZ_AD_BREAK_NOTICE_MS - 1);
        await Promise.resolve();
      });
      expect(settled).not.toHaveBeenCalled();

      await act(async () => {
        jest.advanceTimersByTime(1);
        await Promise.resolve();
      });
      expect(settled).toHaveBeenCalledTimes(1);
      jest.useRealTimers();
    });

    it('takes the notice down when the ad closes', () => {
      const { options, refs } = setup();

      act(() => options()?.onClosed?.());

      expect(refs.setIsAdBreakNoticeVisible).toHaveBeenLastCalledWith(false);
    });

    it('takes the notice down when the ad is abandoned after it', async () => {
      const { refs } = setup();

      await flushPromises();

      // The mocked helper resolves 'skipped', as an abandoned load does.
      expect(refs.setIsAdBreakNoticeVisible).toHaveBeenLastCalledWith(false);
    });

    it('settles a notice still on screen when the room unmounts', async () => {
      jest.useFakeTimers();
      const { options, unmount } = setup();
      const settled = jest.fn();
      let notice: Promise<void> | undefined;
      act(() => {
        notice = options()?.beforePresent?.();
      });
      void notice?.then(settled);

      unmount();
      await act(async () => {
        await Promise.resolve();
      });

      expect(settled).toHaveBeenCalledTimes(1);
      expect(options()?.isCancelled?.()).toBe(true);
      jest.useRealTimers();
    });
  });

  it('bugfix: ends a counting-down notice when the request settles early', async () => {
    jest.useFakeTimers();
    let settleRequest: (outcome: 'shown' | 'skipped') => void = () => undefined;
    mockMaybeShowQuizStartInterstitial.mockReturnValueOnce(
      new Promise<'shown' | 'skipped'>((resolve) => {
        settleRequest = resolve;
      })
    );
    const { options } = setupWithoutClear();
    const settled = jest.fn();
    let notice: Promise<void> | undefined;
    act(() => {
      notice = options()?.beforePresent?.();
    });
    void notice?.then(settled);

    // An SDK error or the load deadline abandons the ad mid-notice.
    await act(async () => {
      settleRequest('skipped');
      await Promise.resolve();
      await Promise.resolve();
    });

    // Settled by the early exit, well before the notice time is up.
    expect(settled).toHaveBeenCalledTimes(1);
    jest.useRealTimers();
  });
});
