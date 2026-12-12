import { useIsFocused } from 'expo-router';
import { useEffect, useEffectEvent, useRef, useState } from 'react';
import { AppState } from 'react-native';
import { isQuizRewardedFlowActive } from '@/lib/quiz-fullscreen-ownership';
import { maybeShowQuizStartInterstitial } from '@/lib/quiz-start-interstitial';
import { QUIZ_AD_BREAK_NOTICE_MS } from './quiz-ad-break-notice-constants';

export function useQuizResultsInterstitial({
  eventId,
  eligible,
  expectedUserId,
  getCurrentUserId,
}: {
  eventId?: string;
  eligible: boolean;
  expectedUserId: string | null;
  getCurrentUserId?: () => string | null;
}): boolean {
  const isFocused = useIsFocused();
  const requestedEventId = useRef<string | null>(null);
  const [coveringEventId, setCoveringEventId] = useState<string | null>(null);
  const canPresent = useEffectEvent(
    (requestEventId: string, requestUserId: string) =>
      eventId === requestEventId &&
      expectedUserId === requestUserId &&
      eligible &&
      isFocused &&
      AppState.currentState === 'active' &&
      (!getCurrentUserId || getCurrentUserId() === requestUserId)
  );

  useEffect(() => {
    if (!eventId || !expectedUserId || !eligible || !isFocused) return;
    let cancelled = false;
    let finishNotice: (() => void) | undefined;
    let noticeTimer: ReturnType<typeof setTimeout> | undefined;
    const isCurrent = () => !cancelled && canPresent(eventId, expectedUserId);
    const settleNotice = () => {
      clearTimeout(noticeTimer);
      finishNotice?.();
      finishNotice = undefined;
    };
    const uncover = () => {
      settleNotice();
      if (!cancelled) setCoveringEventId(null);
    };

    const request = async () => {
      // Let effect cleanup cancel the initial request during development replay.
      await Promise.resolve();
      if (
        !isCurrent() ||
        requestedEventId.current === eventId ||
        isQuizRewardedFlowActive()
      ) {
        return;
      }
      requestedEventId.current = eventId;
      const outcome = await maybeShowQuizStartInterstitial({
        eventId,
        placement: 'quiz_post_results_interstitial',
        isCancelled: () => !isCurrent(),
        beforePresent: () =>
          new Promise<void>((resolve) => {
            finishNotice = resolve;
            setCoveringEventId(eventId);
            noticeTimer = setTimeout(settleNotice, QUIZ_AD_BREAK_NOTICE_MS);
          }),
        onClosed: uncover,
      });
      if (outcome === 'skipped') uncover();
    };
    void request();
    const appStateSubscription = AppState.addEventListener(
      'change',
      (state) => {
        if (state === 'active') void request();
      }
    );

    return () => {
      cancelled = true;
      appStateSubscription.remove();
      settleNotice();
      setCoveringEventId(null);
    };
  }, [eligible, eventId, expectedUserId, isFocused]);

  return coveringEventId !== null && coveringEventId === eventId;
}
