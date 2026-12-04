import { useIsFocused } from 'expo-router';
import { useEffect, useRef } from 'react';
import { fetchQuizResult } from '@/services/quiz-results';
import type { QuizV2Result } from '@/services/quiz-types';

const QUIZ_RESULT_MISS_CONFIRMATION_DELAY_MS = 5_000;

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
    let confirmationTimer: ReturnType<typeof setTimeout> | undefined;
    const isCurrent = () =>
      active && currentUserId.current() === expectedUserId;

    const refresh = async (confirming: boolean) => {
      if (!isCurrent()) return;

      const result = await fetchQuizResult({
        attemptId,
        eventId,
        expectedUserId,
      });
      if (!isCurrent() || result.availability === 'pending') return;

      if (
        !confirming &&
        result.availability === 'unavailable' &&
        result.reason === 'not_found'
      ) {
        confirmationTimer = setTimeout(() => {
          void refresh(true).catch(() => undefined);
        }, QUIZ_RESULT_MISS_CONFIRMATION_DELAY_MS);
        return;
      }

      onResult(result);
    };
    void refresh(false).catch(() => undefined);

    return () => {
      active = false;
      clearTimeout(confirmationTimer);
    };
  }, [attemptId, enabled, eventId, expectedUserId, isFocused, onResult]);
}
