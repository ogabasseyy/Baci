import { useIsFocused } from 'expo-router';
import { type MutableRefObject, useEffect, useRef } from 'react';
import { AppState, type AppStateStatus } from 'react-native';
import { createLogger } from '@/lib/logger';
import { fetchQuizEvents } from '@/services/quiz';
import type { QuizEvent } from '@/services/quiz-types';
import { useAuthStore } from '@/stores/auth-store';
import { useQuizStore } from '@/stores/quiz-store';

const log = createLogger('Quiz');

interface UseQuizLobbyRefreshOptions {
  authUserId: string | null;
  fetchEvents?: () => Promise<QuizEvent[]>;
  onError?: (error: unknown) => void;
}

function runSilentLobbyRefresh(
  expectedUserId: string,
  inFlightRef: MutableRefObject<boolean>,
  fetchEventsRef: MutableRefObject<() => Promise<QuizEvent[]>>,
  onErrorRef: MutableRefObject<((error: unknown) => void) | undefined>
) {
  if (inFlightRef.current) return;
  if (useQuizStore.getState().status !== 'ready') return;
  inFlightRef.current = true;
  void useQuizStore
    .getState()
    .refreshEventsSilently(
      async () => {
        const latest = await fetchEventsRef.current();
        if (useAuthStore.getState().user?.id !== expectedUserId) {
          throw new Error('Quiz account changed during silent refresh');
        }
        return latest;
      },
      (error) => {
        if (useAuthStore.getState().user?.id === expectedUserId) {
          onErrorRef.current?.(error);
        }
      }
    )
    .finally(() => {
      inFlightRef.current = false;
    });
}

/**
 * Silently refreshes the quiz lobby when returning to QuizScreen (on mount
 * while Zustand already holds a cached `ready` list, on screen focus regain
 * such as returning from `/quiz/leaderboards`, or on app foreground resume).
 * Uses the store's generation-guarded `refreshEventsSilently` action so
 * concurrent manual refreshes or account switches are never overwritten.
 */
export function useQuizLobbyRefresh({
  authUserId,
  fetchEvents = fetchQuizEvents,
  onError = (error) => log.warn('Failed to refresh quiz events', error),
}: UseQuizLobbyRefreshOptions) {
  const isFocused = useIsFocused();
  const isFocusedRef = useRef(isFocused);
  const fetchEventsRef = useRef(fetchEvents);
  const onErrorRef = useRef(onError);
  const inFlightRef = useRef(false);
  isFocusedRef.current = isFocused;
  fetchEventsRef.current = fetchEvents;
  onErrorRef.current = onError;

  useEffect(() => {
    if (!authUserId || !isFocused) return;
    runSilentLobbyRefresh(authUserId, inFlightRef, fetchEventsRef, onErrorRef);
  }, [authUserId, isFocused]);

  useEffect(() => {
    if (!authUserId) return;
    let previousAppState: AppStateStatus | string | null | undefined =
      AppState.currentState;

    const subscription = AppState.addEventListener('change', (nextState) => {
      const wasBackground =
        previousAppState === 'background' || previousAppState === 'inactive';
      previousAppState = nextState;
      if (wasBackground && nextState === 'active' && isFocusedRef.current) {
        runSilentLobbyRefresh(
          authUserId,
          inFlightRef,
          fetchEventsRef,
          onErrorRef
        );
      }
    });

    return () => {
      subscription.remove();
    };
  }, [authUserId]);
}
