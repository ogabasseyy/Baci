import type {
  QuizEvent,
  QuizResult,
  QuizV2Result,
} from '@/services/quiz-types';
import type {
  QuizTerminalContext,
  QuizV2LifecycleStatus,
} from '@/stores/quiz-recovery-envelope';
import { QuizAdBreakNotice } from './QuizAdBreakNotice';
import { QuizGameplayAdFooter } from './QuizGameplayAdFooter';
import { QuizResultsPanel } from './QuizResultsPanel';
import type { createQuizStyles } from './QuizScreen.styles';
import { canPlayAnotherQuizAttempt } from './QuizScreen.utils';
import { useQuizEventTimer } from './use-quiz-event-timer';
import { useQuizResultsInterstitial } from './use-quiz-results-interstitial';
import { useQuizServerClock } from './use-quiz-server-clock';
import {
  type QuizBackHandlerRef,
  useQuizBackHandler,
} from './useQuizBackHandler';

type QuizStyles = ReturnType<typeof createQuizStyles>;

interface QuizResultRouteProps {
  /** A failed pre-start ad warmup also withholds the finished-screen ad. */
  adsPrewarmFailed?: boolean;
  backHandlerRef?: QuizBackHandlerRef;
  dismissRecovery: (eventId: string) => void;
  events: QuizEvent[];
  expectedUserId: string | null;
  getCurrentUserId?: () => string | null;
  lifecycle: QuizV2LifecycleStatus;
  onReset: () => void;
  onRetryRecovery: () => void;
  result: QuizResult | null;
  styles: QuizStyles;
  terminalContext: QuizTerminalContext | null;
  v2Result: QuizV2Result | null;
}

export function QuizResultRoute({
  adsPrewarmFailed = false,
  backHandlerRef,
  dismissRecovery,
  events,
  expectedUserId,
  getCurrentUserId,
  lifecycle,
  onReset,
  onRetryRecovery,
  result,
  styles,
  terminalContext,
  v2Result,
}: QuizResultRouteProps) {
  const event = events.find(
    (candidate) => candidate.id === terminalContext?.eventId
  );
  const { offsetMs, serverNowMs } = useQuizServerClock(
    terminalContext?.serverNow ?? event?.serverNow ?? null,
    terminalContext?.serverNow ? undefined : event?.serverNowReceivedAtMs
  );
  useQuizEventTimer({
    eventEndsAt: terminalContext?.eventEndsAt ?? event?.endsAt ?? null,
    isActive: false,
    onExpire: () => undefined,
    shouldTick: lifecycle === 'pending_results',
    serverClockOffsetMs: offsetMs,
  });
  const canPlayAgain = canPlayAnotherQuizAttempt(
    event && terminalContext?.eventEndsAt
      ? { ...event, endsAt: terminalContext.eventEndsAt }
      : event,
    new Date(serverNowMs).toISOString()
  );
  const simulatedPrize =
    event?.mode === 'test' &&
    v2Result?.availability === 'final' &&
    v2Result.rank === 1
      ? (event.prizeProduct ?? null)
      : null;
  const hasPrizeOffer = Boolean(
    (v2Result?.availability === 'final' && v2Result.prizeClaim) ||
      simulatedPrize
  );
  const coverResults = useQuizResultsInterstitial({
    eligible:
      lifecycle === 'final' &&
      v2Result?.availability === 'final' &&
      v2Result.rank !== 1 &&
      !hasPrizeOffer &&
      !adsPrewarmFailed,
    eventId: terminalContext?.eventId,
    expectedUserId,
    getCurrentUserId,
  });
  const returnToLobby = () => {
    if (coverResults) return;
    if (lifecycle === 'pending_results' && !canPlayAgain) return;
    if (terminalContext?.eventId) dismissRecovery(terminalContext.eventId);
    onReset();
    onRetryRecovery();
  };
  useQuizBackHandler(backHandlerRef, returnToLobby);
  const showResultsAd =
    (lifecycle === 'pending_results' || lifecycle === 'final') &&
    v2Result?.availability !== 'unavailable' &&
    !hasPrizeOffer &&
    !coverResults;
  return (
    <>
      <QuizResultsPanel
        adSlot={
          <QuizGameplayAdFooter
            active={showResultsAd}
            layout="inline"
            prewarmFailed={adsPrewarmFailed}
          />
        }
        allowPendingResultsExit={canPlayAgain}
        eventId={terminalContext?.eventId}
        eventEndsAt={terminalContext?.eventEndsAt}
        expectedUserId={expectedUserId}
        getCurrentUserId={getCurrentUserId}
        legacyResult={result}
        lifecycle={lifecycle}
        onReturnToQuizList={returnToLobby}
        prizeName={event?.prizeProduct?.name ?? event?.prizeName}
        serverNow={terminalContext?.serverNow}
        sponsorName={event?.sponsorName}
        sponsorProductSlug={event?.sponsorProductSlug}
        submittedAt={terminalContext?.submittedAt}
        simulatedPrize={simulatedPrize}
        styles={styles}
        v2Result={v2Result}
      />
      {coverResults ? <QuizAdBreakNotice results /> : null}
    </>
  );
}
