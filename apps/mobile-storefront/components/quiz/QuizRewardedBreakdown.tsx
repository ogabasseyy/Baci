import { ActivityIndicator, Pressable, Text, View } from 'react-native';
import { useQuizRewardedBreakdown } from '@/hooks/use-quiz-rewarded-breakdown';
import type { QuizBreakdownScope } from '@/services/quiz-breakdown';
import type { createQuizStyles } from './QuizScreen.styles';

interface QuizRewardedBreakdownProps extends QuizBreakdownScope {
  getCurrentUserId?: () => string | null;
  styles: ReturnType<typeof createQuizStyles>;
}

export function QuizRewardedBreakdown({
  attemptId,
  eventId,
  expectedUserId,
  getCurrentUserId,
  styles,
}: QuizRewardedBreakdownProps) {
  const {
    adFailed,
    available,
    breakdown,
    canWatchAd,
    earned,
    fetchStatus,
    isWatching,
    loadBreakdown,
    watchAd,
  } = useQuizRewardedBreakdown(
    { attemptId, eventId, expectedUserId },
    getCurrentUserId
  );

  if (!available && !earned) return null;
  const loadingAnswers = fetchStatus === 'loading';
  const unavailable = fetchStatus === 'unavailable';
  const buttonText = isWatching
    ? 'Opening ad…'
    : canWatchAd
      ? 'Watch ad'
      : fetchStatus === 'failed'
        ? 'Retry loading answers'
        : 'Unlock Answer Breakdown';

  return (
    <View style={styles.finalStandings}>
      <Text accessibilityRole="header" style={styles.finalStandingsTitle}>
        Answer Breakdown
      </Text>
      {earned && breakdown ? (
        breakdown.map((question, index) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: read-only questions follow immutable issued order
          <View key={index}>
            <Text style={styles.introText}>{question.questionText}</Text>
            <Text style={styles.eventMeta}>
              {question.isCorrect ? 'Correct' : 'Incorrect'}
            </Text>
            <Text style={styles.eventMeta}>
              Your answer: {question.selectedOptionLabel ?? 'No answer'}
            </Text>
            <Text style={styles.eventMeta}>
              Correct answer: {question.correctOptionLabel}
            </Text>
          </View>
        ))
      ) : (
        <>
          <Text style={styles.eventMeta}>
            {canWatchAd
              ? 'See which questions you got right & wrong. Watch a short ad to unlock your Answer Breakdown.'
              : 'Check whether an answer breakdown is available for your round.'}
          </Text>
          {adFailed ? (
            <Text accessibilityLiveRegion="polite" style={styles.eventMeta}>
              The ad could not play. Please try again.
            </Text>
          ) : null}
          {fetchStatus === 'failed' || unavailable ? (
            <Text accessibilityLiveRegion="polite" style={styles.eventMeta}>
              {unavailable
                ? 'An answer breakdown is unavailable for this attempt.'
                : 'Your answer breakdown couldn’t load.'}
            </Text>
          ) : null}
          {loadingAnswers ? (
            <ActivityIndicator accessibilityLabel="Loading your answers" />
          ) : unavailable ? null : (
            <Pressable
              accessibilityRole="button"
              accessibilityState={{ disabled: isWatching }}
              disabled={isWatching}
              onPress={canWatchAd ? watchAd : loadBreakdown}
              style={styles.primaryButton}
            >
              <Text style={styles.primaryButtonText}>{buttonText}</Text>
            </Pressable>
          )}
        </>
      )}
    </View>
  );
}
