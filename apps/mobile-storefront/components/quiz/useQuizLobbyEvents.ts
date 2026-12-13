import { useEffect, useRef } from 'react';
import { createLogger } from '@/lib/logger';
import { fetchQuizEvents } from '@/services/quiz';
import { useQuizStore } from '@/stores/quiz-store';
import { getQuizErrorMessage } from './QuizScreen.utils';
import { useQuizLobbyRefresh } from './useQuizLobbyRefresh';

const log = createLogger('Quiz');

export function useQuizLobbyEvents(
  authUserId: string | null,
  focusedEventId?: string
) {
  const status = useQuizStore((state) => state.status);
  const loadedFocus = useRef<string | null>(null);
  useEffect(() => {
    const focus =
      focusedEventId && authUserId ? `${authUserId}:${focusedEventId}` : null;
    if (!focus) loadedFocus.current = null;
    if (
      status !== 'idle' &&
      !(status === 'ready' && focus && loadedFocus.current !== focus)
    ) {
      return;
    }

    loadedFocus.current = focus;
    let mounted = true;
    const { loadEvents, setError } = useQuizStore.getState();
    loadEvents(() =>
      authUserId ? fetchQuizEvents({ focusedEventId }) : Promise.resolve([])
    ).catch((error) => {
      log.warn('Failed to load quiz events', error);
      if (mounted) setError(getQuizErrorMessage(error, 'Quiz action failed'));
    });
    return () => {
      mounted = false;
    };
  }, [authUserId, focusedEventId, status]);

  const fetchEvents = () =>
    authUserId ? fetchQuizEvents({ focusedEventId }) : Promise.resolve([]);
  useQuizLobbyRefresh({ authUserId, fetchEvents });
  return {
    fetchEvents: authUserId ? fetchEvents : undefined,
    refreshEvents: () => useQuizStore.getState().loadEvents(fetchEvents),
  };
}
