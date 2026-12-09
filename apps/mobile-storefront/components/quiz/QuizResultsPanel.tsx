import type { ReactNode } from 'react';
import { ActivityIndicator, ScrollView, Text, View } from 'react-native';
import type {
  QuizPrizeProduct,
  QuizResult,
  QuizV2Result,
} from '@/services/quiz-types';
import type { QuizV2LifecycleStatus } from '@/stores/quiz-recovery-envelope';
import { QuizPrizeClaimPanel } from './QuizPrizeClaimPanel';
import { QuizResultsActions } from './QuizResultsActions';
import { QuizResultsHero } from './QuizResultsHero';
import { QuizResultsStandings } from './QuizResultsStandings';
import type { createQuizStyles } from './QuizScreen.styles';
import { QuizSponsorShopCta } from './QuizSponsorShopCta';
import { QuizTestPrizeSimulationPanel } from './QuizTestPrizeSimulationPanel';
import { useQuizEventTimer } from './use-quiz-event-timer';
import { useQuizResultsLeaderboard } from './use-quiz-results-leaderboard';
import { useQuizServerClock } from './use-quiz-server-clock';

type QuizStyles = ReturnType<typeof createQuizStyles>;

function formatCountdown(seconds: number) {
  const safeSeconds = Math.max(0, seconds);
  return `${Math.floor(safeSeconds / 60)}:${String(safeSeconds % 60).padStart(2, '0')}`;
}

function formatFinishTime(submittedAt: string | null | undefined) {
  if (!submittedAt) return null;
  const timestamp = Date.parse(submittedAt);
  if (Number.isNaN(timestamp)) return null;
  return new Intl.DateTimeFormat(undefined, {
    hour: 'numeric',
    minute: '2-digit',
    second: '2-digit',
  }).format(timestamp);
}

interface QuizResultsPanelProps {
  /** Ad shown under the standings while players wait for the quiz to end. */
  adSlot?: ReactNode;
  currentPlayerDisplayName?: string | null;
  eventId?: string | null;
  eventEndsAt?: string | null;
  expectedUserId?: string | null;
  getCurrentUserId?: () => string | null;
  legacyResult: QuizResult | null;
  lifecycle: QuizV2LifecycleStatus;
  allowPendingResultsExit?: boolean;
  onReturnToQuizList?: () => void;
  serverNow?: string | null;
  sponsorName?: string | null;
  sponsorProductSlug?: string | null;
  submittedAt?: string | null;
  simulatedPrize?: QuizPrizeProduct | null;
  styles: QuizStyles;
  v2Result: QuizV2Result | null;
}

export function QuizResultsPanel({
  adSlot = null,
  currentPlayerDisplayName = null,
  eventId = null,
  eventEndsAt = null,
  expectedUserId = null,
  getCurrentUserId,
  legacyResult,
  lifecycle,
  allowPendingResultsExit = false,
  onReturnToQuizList,
  serverNow = null,
  sponsorName = null,
  sponsorProductSlug = null,
  submittedAt = null,
  simulatedPrize = null,
  styles,
  v2Result,
}: QuizResultsPanelProps) {
  const { offsetMs } = useQuizServerClock(serverNow);
  const eventTimer = useQuizEventTimer({
    eventEndsAt,
    isActive: false,
    onExpire: () => undefined,
    shouldTick: lifecycle === 'pending_results',
    serverClockOffsetMs: offsetMs,
  });
  // Start loading the live board as soon as the player finishes.
  const shouldLoadLeaderboard =
    (lifecycle === 'final' || lifecycle === 'pending_results') &&
    v2Result?.availability !== 'unavailable' &&
    Boolean(eventId && expectedUserId);
  const awaitingSelfEntry = lifecycle === 'pending_results';
  const board = useQuizResultsLeaderboard({
    awaitingSelfEntry,
    enabled: shouldLoadLeaderboard,
    eventHasEnded: eventTimer.hasEnded,
    eventId,
    expectedUserId,
    lifecycle,
    getCurrentUserId,
    deferFinalUntilPublished: true,
  });
  const { leaderboard, leaderboardError, liveBoardHidden, participantCount } =
    board;
  const currentPlayer =
    leaderboard?.currentPlayer ??
    leaderboard?.entries.find((entry) => entry.isCurrentCustomer);
  const personalScore =
    leaderboard?.status === 'live' &&
    leaderboard.currentPlayer?.isCurrentCustomer &&
    ['submitted', 'scored'].includes(leaderboard.currentPlayer.status) &&
    Number.isFinite(leaderboard.currentPlayer.score)
      ? leaderboard.currentPlayer.score
      : null;
  // Only a real submission timestamp is shown as the finish time; the server
  // clock is not one, so without it the line stays generic.
  const finishTime = formatFinishTime(
    submittedAt ?? currentPlayer?.submittedAt
  );
  if (lifecycle !== 'idle') {
    const canReturnToQuizList = Boolean(
      onReturnToQuizList &&
        (lifecycle !== 'pending_results' || allowPendingResultsExit)
    );
    const title =
      v2Result?.availability === 'unavailable'
        ? v2Result.reason === 'tester_revoked'
          ? 'Quiz access ended'
          : 'Quiz result unavailable'
        : lifecycle === 'pending_results'
          ? eventTimer.hasEnded
            ? 'Time is up!'
            : "You're all done!"
          : lifecycle === 'event_cancelled'
            ? 'Quiz cancelled'
            : v2Result?.availability === 'final'
              ? `You placed #${v2Result.rank}`
              : 'Quiz complete';
    const isWinner = v2Result?.availability === 'final' && v2Result.rank === 1;
    return (
      <View accessibilityRole="alert" style={styles.resultsLayout}>
        <ScrollView
          contentContainerStyle={styles.resultsScrollContent}
          style={styles.resultsScroll}
          testID="quiz-results-scroll"
        >
          <View style={styles.resultCard}>
            <QuizResultsHero
              isWinner={isWinner}
              lifecycle={lifecycle}
              styles={styles}
              title={title}
            />
            {lifecycle === 'pending_results' &&
            v2Result?.availability === 'pending' &&
            shouldLoadLeaderboard &&
            personalScore !== null ? (
              <View style={styles.scoreSummary}>
                <Text style={styles.scoreValue}>{personalScore}</Text>
                <Text style={styles.scoreLabel}>Provisional best score</Text>
              </View>
            ) : null}
            {v2Result?.availability === 'unavailable' ? (
              <Text style={styles.eventMeta}>
                {v2Result.reason === 'tester_revoked'
                  ? 'Your tester access was removed before this result was published.'
                  : 'We could not find this quiz attempt. Return to the quiz list and try again.'}
              </Text>
            ) : null}
            {lifecycle === 'pending_results' &&
            v2Result?.availability !== 'unavailable' ? (
              eventTimer.hasEnded ? (
                <View style={styles.countingRow}>
                  <ActivityIndicator
                    accessibilityLabel="Opening final standings"
                    color={styles.stageCountdown.color}
                  />
                  <Text style={styles.countingText}>Counting the scores…</Text>
                </View>
              ) : (
                <View style={styles.stageCountdownBlock}>
                  <Text style={styles.stageCountdownLabel}>Quiz ends in</Text>
                  <Text
                    accessibilityRole="timer"
                    style={styles.stageCountdown}
                    testID="quiz-results-countdown"
                  >
                    {formatCountdown(eventTimer.remainingSeconds)}
                  </Text>
                  <Text style={styles.stageCountdownHint}>
                    Winners are announced the moment it hits zero
                  </Text>
                </View>
              )
            ) : null}
            {(lifecycle === 'final' || lifecycle === 'pending_results') &&
            shouldLoadLeaderboard ? (
              <QuizResultsStandings
                awaitingSelfEntry={awaitingSelfEntry && !currentPlayer}
                currentPlayerDisplayName={currentPlayerDisplayName}
                leaderboard={leaderboard}
                leaderboardError={leaderboardError}
                liveBoardHidden={liveBoardHidden}
                participantCount={participantCount}
                styles={styles}
              />
            ) : null}
            {lifecycle === 'pending_results' &&
            v2Result?.availability !== 'unavailable' ? (
              <Text style={styles.finishTimeLine}>
                {finishTime
                  ? `You finished at ${finishTime}. `
                  : 'Your finish time is recorded. '}
                Ties go to the faster finish.
              </Text>
            ) : null}
            {/* Keep ad visible on non-winning boards, hidden on prize claims. */}
            {(lifecycle === 'pending_results' ||
              (lifecycle === 'final' &&
                !(v2Result?.availability === 'final' && v2Result.prizeClaim) &&
                !simulatedPrize)) &&
            v2Result?.availability !== 'unavailable'
              ? adSlot
              : null}
            {v2Result?.availability === 'final' && v2Result.prizeClaim ? (
              <QuizPrizeClaimPanel
                prizeClaim={v2Result.prizeClaim}
                styles={styles}
              />
            ) : v2Result?.availability === 'final' && simulatedPrize ? (
              <QuizTestPrizeSimulationPanel
                prize={simulatedPrize}
                styles={styles}
              />
            ) : lifecycle === 'final' &&
              v2Result?.availability === 'final' &&
              !isWinner &&
              sponsorProductSlug ? (
              <QuizSponsorShopCta
                sponsorName={sponsorName}
                sponsorProductSlug={sponsorProductSlug}
                styles={styles}
              />
            ) : null}
          </View>
        </ScrollView>
        <QuizResultsActions
          onReturnToQuizList={
            canReturnToQuizList ? onReturnToQuizList : undefined
          }
          returnLabel={
            lifecycle === 'pending_results' ? 'Play again' : 'Back to quizzes'
          }
          showHistory={v2Result?.availability === 'final'}
          styles={styles}
        />
      </View>
    );
  }
  if (!legacyResult) return null;
  return (
    <View
      accessibilityLabel={`Quiz result: ${legacyResult.correctAnswers} of ${legacyResult.totalQuestions} correct`}
      accessibilityRole="alert"
      style={styles.resultsLayout}
    >
      <ScrollView
        contentContainerStyle={styles.resultsScrollContent}
        style={styles.resultsScroll}
        testID="quiz-results-scroll"
      >
        <View style={styles.resultCard}>
          <Text style={styles.resultTitle}>Result</Text>
          <Text style={styles.resultScore}>
            {legacyResult.correctAnswers} of {legacyResult.totalQuestions}{' '}
            correct
          </Text>
          {legacyResult.prizeClaim ? (
            <QuizPrizeClaimPanel
              prizeClaim={legacyResult.prizeClaim}
              styles={styles}
            />
          ) : (
            <Text style={styles.eventMeta}>
              {legacyResult.prizeEligible
                ? 'Prize entry recorded'
                : 'Practice result only'}
            </Text>
          )}
        </View>
      </ScrollView>
      <QuizResultsActions
        onReturnToQuizList={onReturnToQuizList}
        returnLabel="Back to quizzes"
        showHistory={false}
        styles={styles}
      />
    </View>
  );
}
