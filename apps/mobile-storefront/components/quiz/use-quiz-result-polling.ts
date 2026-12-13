import { createQuizPacingRatchet } from '@baci/shared/lib/quiz-pacing';
import { useEffect, useRef } from 'react';
import { AppState } from 'react-native';
import {
  fetchQuizResult,
  type QuizResultPacingUpdate,
} from '@/services/quiz-results';
import type { QuizEventBackendMode, QuizV2Result } from '@/services/quiz-types';
import { backoffDelay } from './quiz-backoff-delay';
import { isOverloadError } from './quiz-is-overload-error';
import { randomDelay } from './quiz-random-delay';
import { withSpread } from './quiz-with-spread';
import { useQuizResultRealtimeWakeup } from './use-quiz-result-realtime-wakeup';

import { useQuizServerClock } from './use-quiz-server-clock';

export const QUIZ_RESULT_POLL_INTERVAL_MS = 5_000;
export const QUIZ_RESULT_POLL_MAX_INTERVAL_MS = 30_000;
export const QUIZ_RESULT_POST_DEADLINE_FALLBACK_MIN_MS = 8_000;
const QUIZ_RESULT_POST_DEADLINE_FALLBACK_JITTER_MS = 4_000;
// Spread of the realtime "results ready" wake-up so thousands of phones do
// not all poll in the same instant.
export const QUIZ_RESULT_WAKEUP_MAX_DELAY_MS = 4_000;
// An attempt with no timely answers never receives a published rank.
const EDGE_RANK_GRACE_MS = 5 * 60_000;
const QUIZ_RESULT_OVERLOAD_RETRY_FLOOR_MS = 15_000;

function getStableFallbackDelayMs(attemptId: string): number {
  let hash = 0;
  for (const character of attemptId) {
    hash = (hash * 31 + character.charCodeAt(0)) >>> 0;
  }
  return (
    QUIZ_RESULT_POST_DEADLINE_FALLBACK_MIN_MS +
    (hash % QUIZ_RESULT_POST_DEADLINE_FALLBACK_JITTER_MS)
  );
}

function getPendingPollDelayMs(
  availableAt: string | null,
  attemptId: string,
  options: {
    closeJitterMs?: number | null;
    postClosePollMs?: number | null;
    nowMs?: number;
  } = {}
): number {
  const nowMs = options.nowMs ?? Date.now();
  const availableAtMs = availableAt ? Date.parse(availableAt) : Number.NaN;
  if (Number.isFinite(availableAtMs) && availableAtMs > nowMs) {
    const waitMs = availableAtMs - nowMs;
    if (waitMs >= QUIZ_RESULT_POLL_MAX_INTERVAL_MS) {
      return withSpread(QUIZ_RESULT_POLL_MAX_INTERVAL_MS);
    }
    const maxJitter =
      typeof options.closeJitterMs === 'number' &&
      Number.isFinite(options.closeJitterMs)
        ? Math.max(0, options.closeJitterMs)
        : QUIZ_RESULT_WAKEUP_MAX_DELAY_MS;
    return waitMs + randomDelay(maxJitter);
  }
  if (
    typeof options.postClosePollMs === 'number' &&
    Number.isFinite(options.postClosePollMs)
  ) {
    return withSpread(options.postClosePollMs);
  }
  if (Number.isFinite(availableAtMs)) {
    return getStableFallbackDelayMs(attemptId);
  }
  return withSpread(QUIZ_RESULT_POLL_MAX_INTERVAL_MS);
}

// 5 s doubling to 30 s, with +/- 20% spread so phones that failed the same
// request do not all retry in the same instant, and never sooner than 15 s
// once the server has said it is rate limiting or overloaded.
function getFailedPollDelayMs(
  consecutiveFailures: number,
  error: unknown
): number {
  return backoffDelay({
    baseMs: QUIZ_RESULT_POLL_INTERVAL_MS,
    failures: consecutiveFailures,
    capMs: QUIZ_RESULT_POLL_MAX_INTERVAL_MS,
    floorMs: isOverloadError(error) ? QUIZ_RESULT_OVERLOAD_RETRY_FLOOR_MS : 0,
  });
}

export function useQuizResultPolling({
  attemptId,
  backendMode = 'postgres',
  enabled,
  eventEndsAt = null,
  eventId,
  expectedUserId,
  getCurrentUserId,
  onResult,
  serverNow = null,
}: {
  attemptId: string | null;
  backendMode?: QuizEventBackendMode;
  enabled: boolean;
  eventEndsAt?: string | null;
  eventId: string | null;
  expectedUserId: string | null;
  getCurrentUserId?: () => string | null;
  serverNow?: string | null;
  onResult: (result: QuizV2Result) => void;
}) {
  const { offsetMs } = useQuizServerClock(serverNow);
  const currentUserIdRef = useRef(getCurrentUserId);
  const pollNowRef = useRef<() => void>(() => undefined);
  currentUserIdRef.current = getCurrentUserId;
  useQuizResultRealtimeWakeup({
    enabled:
      enabled &&
      backendMode !== 'edge_rooms' &&
      Boolean(attemptId && expectedUserId),
    eventId,
    onWakeup: () => pollNowRef.current(),
  });

  useEffect(() => {
    if (!enabled || !attemptId || !expectedUserId) return;

    let cancelled = false;
    let inFlight = false;
    let resumeAfterFlight = false;
    let consecutiveFailures = 0;
    let hasObservedPollHint = false;
    let hasObservedOverload = false;
    let postCloseRatchet = createQuizPacingRatchet(
      QUIZ_RESULT_POLL_INTERVAL_MS
    );
    let closeJitterHintMs: number | null = null;
    let edgeEndsAtHint = eventEndsAt;
    const pollingStartedAt = Date.now() + offsetMs;
    let appIsActive =
      AppState.currentState !== 'background' &&
      AppState.currentState !== 'inactive';
    let timeoutId: ReturnType<typeof setTimeout> | undefined;
    let wakeupId: ReturnType<typeof setTimeout> | undefined;
    const clearWakeup = () => {
      if (wakeupId) clearTimeout(wakeupId);
      wakeupId = undefined;
    };

    const schedule = (delayMs = QUIZ_RESULT_POLL_INTERVAL_MS) => {
      if (cancelled || !appIsActive) return;
      timeoutId = setTimeout(poll, delayMs);
    };
    const poll = async () => {
      if (cancelled || !appIsActive || inFlight) return;
      // This request already answers a pending "results ready" wake-up, so
      // the delayed wake-up poll must not send a second one behind it.
      clearWakeup();
      inFlight = true;
      let shouldContinue = false;
      let nextDelayMs = QUIZ_RESULT_POLL_INTERVAL_MS;
      try {
        const handlePacingUpdate = (update: QuizResultPacingUpdate) => {
          if (update.edgeEndsAt) edgeEndsAtHint = update.edgeEndsAt;
          if (update.closeJitterMs !== null) {
            closeJitterHintMs =
              closeJitterHintMs === null
                ? update.closeJitterMs
                : Math.max(closeJitterHintMs, update.closeJitterMs);
          }
          if (update.pollAfterMs !== null) {
            if (!hasObservedPollHint && !hasObservedOverload) {
              hasObservedPollHint = true;
              postCloseRatchet = createQuizPacingRatchet(update.pollAfterMs);
            } else {
              hasObservedPollHint = true;
              postCloseRatchet.observeHint(update.pollAfterMs);
            }
          }
        };
        const result = await fetchQuizResult({
          attemptId,
          eventId,
          expectedUserId,
          onPacingUpdate: handlePacingUpdate,
        });
        consecutiveFailures = 0;
        const closeMs = Date.parse(edgeEndsAtHint ?? '');
        const rankDeadlineMs =
          (Number.isFinite(closeMs) ? closeMs : pollingStartedAt) +
          EDGE_RANK_GRACE_MS;
        const isPendingEdgeMaterialization =
          backendMode === 'edge_rooms' &&
          result.availability === 'unavailable' &&
          result.reason === 'not_found' &&
          Date.now() + offsetMs < rankDeadlineMs;
        if (result.availability === 'pending' || isPendingEdgeMaterialization) {
          shouldContinue = true;
          const effectiveAvailableAt =
            result.availability === 'pending' && result.availableAt
              ? result.availableAt
              : edgeEndsAtHint;
          nextDelayMs = getPendingPollDelayMs(effectiveAvailableAt, attemptId, {
            closeJitterMs: closeJitterHintMs,
            nowMs: Date.now() + offsetMs,
            postClosePollMs:
              hasObservedPollHint || hasObservedOverload
                ? postCloseRatchet.current()
                : null,
          });
        }
        if (cancelled) return;
        if (
          currentUserIdRef.current &&
          currentUserIdRef.current() !== expectedUserId
        ) {
          cancelled = true;
          return;
        }
        if (!isPendingEdgeMaterialization) {
          onResult(result);
        }
      } catch (error) {
        shouldContinue = true;
        consecutiveFailures += 1;
        if (isOverloadError(error)) {
          hasObservedOverload = true;
          postCloseRatchet.observeOverload();
        }
        nextDelayMs = getFailedPollDelayMs(consecutiveFailures, error);
      } finally {
        inFlight = false;
        if (cancelled || !shouldContinue) {
          resumeAfterFlight = false;
        } else if (resumeAfterFlight && appIsActive) {
          resumeAfterFlight = false;
          void poll();
        } else {
          schedule(nextDelayMs);
        }
      }
    };
    pollNowRef.current = () => {
      // A wake-up already waiting keeps its delay: repeated wake-ups
      // (reconnects, duplicate broadcasts) must not keep pushing the poll back.
      if (cancelled || !appIsActive || wakeupId) return;
      wakeupId = setTimeout(() => {
        wakeupId = undefined;
        if (timeoutId) clearTimeout(timeoutId);
        timeoutId = undefined;
        if (cancelled || !appIsActive) return;
        if (inFlight) {
          resumeAfterFlight = true;
          return;
        }
        void poll();
      }, randomDelay(QUIZ_RESULT_WAKEUP_MAX_DELAY_MS));
    };

    void poll();
    const subscription = AppState.addEventListener('change', (nextState) => {
      if (timeoutId) clearTimeout(timeoutId);
      timeoutId = undefined;
      if (nextState !== 'active') clearWakeup();
      appIsActive = nextState === 'active';
      if (!appIsActive) return;
      if (inFlight) {
        resumeAfterFlight = true;
        return;
      }
      resumeAfterFlight = false;
      void poll();
    });

    return () => {
      cancelled = true;
      pollNowRef.current = () => undefined;
      clearWakeup();
      if (timeoutId) clearTimeout(timeoutId);
      subscription.remove();
    };
  }, [
    attemptId,
    backendMode,
    enabled,
    eventEndsAt,
    eventId,
    expectedUserId,
    onResult,
    offsetMs,
  ]);
}
