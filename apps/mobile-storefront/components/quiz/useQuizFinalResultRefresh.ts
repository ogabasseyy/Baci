import { useIsFocused } from 'expo-router';
import { useEffect, useRef } from 'react';
import { fetchQuizResult } from '@/services/quiz-results';
import type { QuizV2Result } from '@/services/quiz-types';

interface UseQuizFinalResultRefreshInput {
  attemptId: string | null;
  enabled: boolean;
  eventId: string | null;
  expectedUserId: string | null;
  getCurrentUserId: () => string | null;
  onResult: (result: QuizV2Result) => void;
}

/** Refreshes a terminal result when the player returns from checkout. */
export function useQuizFinalResultRefresh({
  attemptId,
  enabled,
  eventId,
  expectedUserId,
  getCurrentUserId,
  onResult,
}: UseQuizFinalResultRefreshInput) {
  const hasFocused = useRef(false);
  const currentUserId = useRef(getCurrentUserId);
  currentUserId.current = getCurrentUserId;
  const isFocused = useIsFocused();

  useEffect(() => {
    if (!isFocused) return;
    const shouldRefresh = hasFocused.current;
    hasFocused.current = true;
    if (!shouldRefresh || !enabled || !attemptId || !expectedUserId) return;

    let active = true;
    void fetchQuizResult({ attemptId, eventId, expectedUserId })
      .then((result) => {
        if (!active || currentUserId.current() !== expectedUserId) return;
        if (
          result.availability === 'pending' ||
          (result.availability === 'unavailable' &&
            result.reason === 'not_found')
        )
          return;
        onResult(result);
      })
      .catch(() => undefined);

    return () => {
      active = false;
    };
  }, [attemptId, enabled, eventId, expectedUserId, isFocused, onResult]);
}
