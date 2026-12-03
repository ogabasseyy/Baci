import { useEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';
import { isQuizRewardedFlowActive } from '@/lib/quiz-fullscreen-ownership';
import type { QuizEvent } from '@/services/quiz-types';
import { randomDelay } from './quiz-random-delay';
import {
  WAITING_ROOM_KICKOFF_SPREAD_MS,
  WAITING_ROOM_LATE_JOIN_SPREAD_MS,
} from './quiz-waiting-room-constants';
import {
  waitingRoomPendingDelay,
  waitingRoomRetryDelay,
} from './quiz-waiting-room-retry-delay';
import { getRemainingSeconds, isTerminal } from './quiz-waiting-room-timing';
import { withSpread } from './quiz-with-spread';
import { calculateQuizServerClockOffset } from './use-quiz-server-clock';
import { useQuizStartHold } from './use-quiz-start-hold';
import { useQuizStartInterstitialRequest } from './use-quiz-start-interstitial-request';

const CLOCK_TICK_MS = 250;
const BOUNDARY_REFRESH_INTERVAL_MS = 1_000;

type RefreshEvents = () => Promise<QuizEvent[]>;

export interface QuizWaitingRoomState {
  error: string | null;
  event: QuizEvent;
  /** True while a pre-quiz interstitial owns the screen (hides banners). */
  isFullscreenAdActive: boolean;
  /** True while the non-interactive pre-interstitial ad-break notice is up. */
  isAdBreakNoticeVisible: boolean;
  isRefreshing: boolean;
  remainingSeconds: number;
}

export function useQuizWaitingRoom({
  event: initialEvent,
  onEventsUpdated,
  onExit,
  onStart,
  refresh,
  suspended = false,
  isRewardedAdActive = false,
}: {
  event: QuizEvent;
  onEventsUpdated?: (events: QuizEvent[]) => void;
  onExit: () => void;
  onStart: (eventId: string, termsAccepted: true) => void;
  refresh: RefreshEvents;
  /** While true, a pending interstitial load is abandoned. */
  suspended?: boolean;
  /** While true, a start boundary waits until the rewarded ad closes. */
  isRewardedAdActive?: boolean;
}): QuizWaitingRoomState {
  const [event, setEvent] = useState(initialEvent);
  const [offsetMs, setOffsetMs] = useState(() =>
    initialEvent.serverNow
      ? calculateQuizServerClockOffset(
          initialEvent.serverNow,
          initialEvent.serverNowReceivedAtMs
        )
      : 0
  );
  const [remainingSeconds, setRemainingSeconds] = useState(() =>
    getRemainingSeconds(initialEvent, offsetMs)
  );
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [isFullscreenAdActive, setIsFullscreenAdActive] = useState(false);
  const isFullscreenAdActiveRef = useRef(false);
  const [isAdBreakNoticeVisible, setIsAdBreakNoticeVisible] = useState(false);
  // A start boundary that lands while the interstitial owns the screen waits
  // here until the ad closes instead of starting timed play behind it.
  const pendingStartRef = useRef<QuizEvent | null>(null);
  // Combined covering flag (rewarded ad or rules modal): a boundary that
  // lands while either covers the lobby waits in the pending-start path.
  const isStartBlockedRef = useRef(isRewardedAdActive || suspended);
  const [error, setError] = useState<string | null>(null);
  const eventRef = useRef(initialEvent);
  const offsetRef = useRef(offsetMs);
  const refreshRef = useRef(refresh);
  const onEventsUpdatedRef = useRef(onEventsUpdated);
  const onExitRef = useRef(onExit);
  const onStartRef = useRef(onStart);
  const refreshRequestIdRef = useRef(0);
  const refreshGenerationRef = useRef(0);
  const inFlightRequestRef = useRef<number | null>(null);
  const refreshAuthoritativeRef = useRef<() => Promise<void>>(
    async () => undefined
  );
  const startedRef = useRef(false);
  const stoppedRef = useRef(false);
  const suspendedRef = useRef(suspended);
  const nextBoundaryRefreshAtRef = useRef(0);
  const boundaryFailuresRef = useRef(0);
  const boundaryPendingRef = useRef(0);
  const appStateRef = useRef<typeof AppState.currentState>(
    AppState.currentState
  );

  refreshRef.current = refresh;
  onEventsUpdatedRef.current = onEventsUpdated;
  onExitRef.current = onExit;
  onStartRef.current = onStart;
  suspendedRef.current = suspended;

  const applyRefreshedEvent = (nextEvent: QuizEvent) => {
    eventRef.current = nextEvent;
    setEvent(nextEvent);
    if (nextEvent.serverNow) {
      const nextOffset = calculateQuizServerClockOffset(
        nextEvent.serverNow,
        nextEvent.serverNowReceivedAtMs
      );
      offsetRef.current = nextOffset;
      setOffsetMs(nextOffset);
    }
    if (isTerminal(nextEvent.status)) {
      stoppedRef.current = true;
      onExitRef.current();
      return;
    }
    if (
      !startedRef.current &&
      appStateRef.current === 'active' &&
      (nextEvent.status === 'active' || nextEvent.status === 'open')
    ) {
      // Hold start while a covering surface owns the screen (interstitial,
      // rewarded ad, or rules modal); the start-hold hook or ad close flushes
      // it. Read synchronous rewarded ownership too since the prop arrives via
      // a passive effect. The 1.5 s ad-break notice is cleared below.
      if (
        isFullscreenAdActiveRef.current ||
        isStartBlockedRef.current ||
        isQuizRewardedFlowActive()
      ) {
        pendingStartRef.current = nextEvent;
        return;
      }
      startedRef.current = true;
      setIsAdBreakNoticeVisible(false);
      onStartRef.current(nextEvent.id, true);
    }
  };

  refreshAuthoritativeRef.current = async () => {
    if (inFlightRequestRef.current !== null || stoppedRef.current) return;
    const requestId = ++refreshRequestIdRef.current;
    const requestGeneration = refreshGenerationRef.current;
    inFlightRequestRef.current = requestId;
    setIsRefreshing(true);
    try {
      const events = await refreshRef.current();
      if (
        stoppedRef.current ||
        requestGeneration !== refreshGenerationRef.current ||
        inFlightRequestRef.current !== requestId
      )
        return;
      onEventsUpdatedRef.current?.(events);
      const nextEvent = events.find(
        (candidate) => candidate.id === eventRef.current.id
      );
      boundaryFailuresRef.current = 0;
      if (nextEvent) {
        setError(null);
        applyRefreshedEvent(nextEvent);
        if (!stoppedRef.current && nextEvent.status === 'scheduled') {
          // Answered but not active yet: widen the gap on each such answer.
          boundaryPendingRef.current += 1;
          nextBoundaryRefreshAtRef.current =
            Date.now() + waitingRoomPendingDelay(boundaryPendingRef.current);
        }
      } else {
        setError('This quiz is no longer available.');
        stoppedRef.current = true;
        onExitRef.current();
      }
    } catch (error) {
      if (
        requestGeneration === refreshGenerationRef.current &&
        inFlightRequestRef.current === requestId
      ) {
        setError('Waiting for the latest quiz status.');
        boundaryFailuresRef.current += 1;
        nextBoundaryRefreshAtRef.current =
          Date.now() +
          waitingRoomRetryDelay(boundaryFailuresRef.current, error);
      }
    } finally {
      if (inFlightRequestRef.current === requestId) {
        inFlightRequestRef.current = null;
        setIsRefreshing(false);
      }
    }
  };

  useQuizStartHold({
    appStateRef,
    isFullscreenAdActiveRef,
    isStartBlocked: isRewardedAdActive || suspended,
    isStartBlockedRef,
    onStartRef,
    pendingStartRef,
    startedRef,
    stoppedRef,
  });

  useQuizStartInterstitialRequest({
    appStateRef,
    eventId: initialEvent.id,
    getRemainingSeconds: () =>
      getRemainingSeconds(eventRef.current, offsetRef.current),
    isFullscreenAdActiveRef,
    isStartBlockedRef,
    onStartRef,
    pendingStartRef,
    setIsAdBreakNoticeVisible,
    setIsFullscreenAdActive,
    startedRef,
    stoppedRef,
    suspendedRef,
  });

  useEffect(() => {
    let mounted = true;
    const enteredAfterStart =
      eventRef.current.startsAt != null &&
      Number.isFinite(Date.parse(eventRef.current.startsAt)) &&
      getRemainingSeconds(eventRef.current, offsetRef.current) === 0;
    const tick = () => {
      if (
        !mounted ||
        stoppedRef.current ||
        appStateRef.current === 'background' ||
        appStateRef.current === 'inactive'
      )
        return;
      const nextRemainingSeconds = getRemainingSeconds(
        eventRef.current,
        offsetRef.current
      );
      setRemainingSeconds(nextRemainingSeconds);
      // While counting down, re-arm: each time the countdown reaches zero the
      // first refresh waits a fresh random offset, to spread the phones.
      if (nextRemainingSeconds !== 0) {
        nextBoundaryRefreshAtRef.current = 0;
        boundaryPendingRef.current = 0;
      }
      if (nextRemainingSeconds === 0) {
        const now = Date.now();
        nextBoundaryRefreshAtRef.current ||=
          now +
          randomDelay(
            enteredAfterStart
              ? WAITING_ROOM_LATE_JOIN_SPREAD_MS
              : WAITING_ROOM_KICKOFF_SPREAD_MS
          );
        if (now >= nextBoundaryRefreshAtRef.current) {
          nextBoundaryRefreshAtRef.current =
            now + withSpread(BOUNDARY_REFRESH_INTERVAL_MS);
          void refreshAuthoritativeRef.current();
        }
      }
    };
    tick();
    const interval = setInterval(tick, CLOCK_TICK_MS);
    const subscription = AppState.addEventListener('change', (nextState) => {
      const wasActive = appStateRef.current === 'active';
      appStateRef.current = nextState;
      if (nextState === 'background' || nextState === 'inactive') {
        refreshGenerationRef.current += 1;
        inFlightRequestRef.current = null;
        setIsRefreshing(false);
      }
      if (!wasActive && nextState === 'active')
        void refreshAuthoritativeRef.current();
    });
    return () => {
      mounted = false;
      stoppedRef.current = true;
      clearInterval(interval);
      subscription?.remove?.();
    };
  }, []);

  return {
    error,
    event,
    isAdBreakNoticeVisible,
    isFullscreenAdActive,
    isRefreshing,
    remainingSeconds,
  };
}
