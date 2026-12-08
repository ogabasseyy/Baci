import { useEffect, useRef } from 'react';
import { AppState, type AppStateStatus } from 'react-native';
import type { QuizEvent } from '@/services/quiz-types';
import { useAuthStore } from '@/stores/auth-store';
import { useQuizStore } from '@/stores/quiz-store';

interface UseQuizLobbyRefreshOptions {
  authUserId: string | null;
  fetchEvents: () => Promise<QuizEvent[]>;
  onError?: (error: unknown) => void;
}

/**
 * Silently refreshes the quiz lobby when returning to QuizScreen (on mount
 * while Zustand already holds a cached `ready` list) or when the app returns
 * to the foreground, so newly scheduled/live quizzes appear without requiring
 * a manual pull-to-refresh or app restart.
 */
export function useQuizLobbyRefresh({
  authUserId,
  fetchEvents,
  onError,
}: UseQuizLobbyRefreshOptions) {
  const fetchEventsRef = useRef(fetchEvents);
  const onErrorRef = useRef(onError);
  const inFlightRef = useRef(false);
  fetchEventsRef.current = fetchEvents;
  onErrorRef.current = onError;

  useEffect(() => {
    if (!authUserId) return;
    let mounted = true;
    let previousAppState: AppStateStatus = AppState.currentState;

    const refreshIfReady = () => {
      if (inFlightRef.current) return;
      if (useQuizStore.getState().status !== 'ready') return;
      const expectedUserId = authUserId;
      inFlightRef.current = true;
      fetchEventsRef
        .current()
        .then((latest) => {
          if (!mounted) return;
          if (useAuthStore.getState().user?.id !== expectedUserId) return;
          if (useQuizStore.getState().status !== 'ready') return;
          useQuizStore.setState({ events: latest });
        })
        .catch((error: unknown) => {
          if (mounted) onErrorRef.current?.(error);
        })
        .finally(() => {
          inFlightRef.current = false;
        });
    };

    refreshIfReady();

    const subscription = AppState.addEventListener('change', (nextState) => {
      const wasBackground =
        previousAppState === 'background' || previousAppState === 'inactive';
      previousAppState = nextState;
      if (wasBackground && nextState === 'active') {
        refreshIfReady();
      }
    });

    return () => {
      mounted = false;
      subscription.remove();
    };
  }, [authUserId]);
}
