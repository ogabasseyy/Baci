import type {
  QuizEvent,
  QuizResult,
  QuizV2Result,
} from '@/services/quiz-types';
import { useAuthStore } from '@/stores/auth-store';
import type {
  QuizTerminalContext,
  QuizV2LifecycleStatus,
} from '@/stores/quiz-recovery-envelope';
import { QuizGameplayAdFooter } from './QuizGameplayAdFooter';
import { QuizResultsPanel } from './QuizResultsPanel';
import type { createQuizStyles } from './QuizScreen.styles';
import { canPlayAnotherQuizAttempt } from './QuizScreen.utils';
import { useQuizEventTimer } from './use-quiz-event-timer';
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
  const currentPlayerDisplayName = useAuthStore(
    (state) => state.customer?.username || state.customer?.first_name || null
  );
  const event = events.find(
    (candidate) => candidate.id === terminalContext?.eventId
  );
  const { offsetMs } = useQuizServerClock(terminalContext?.serverNow ?? null);
  const eventTimer = useQuizEventTimer({
    eventEndsAt: terminalContext?.eventEndsAt ?? event?.endsAt ?? null,
    isActive: false,
    onExpire: () => undefined,
    shouldTick: lifecycle === 'pending_results',
    serverClockOffsetMs: offsetMs,
  });
  const canPlayAgain = canPlayAnotherQuizAttempt(
    event,
    eventTimer.hasEnded
      ? (terminalContext?.eventEndsAt ?? event?.endsAt)
      : terminalContext?.serverNow
  );
  const returnToLobby = () => {
    if (lifecycle === 'pending_results' && !canPlayAgain) return;
    if (terminalContext?.eventId) dismissRecovery(terminalContext.eventId);
    onReset();
    onRetryRecovery();
  };
  useQuizBackHandler(backHandlerRef, returnToLobby);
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
  const showResultsAd =
    (lifecycle === 'pending_results' || lifecycle === 'final') &&
    v2Result?.availability !== 'unavailable' &&
    !hasPrizeOffer;
  return (
    <QuizResultsPanel
      adSlot={
        <QuizGameplayAdFooter
          active={showResultsAd}
          layout="inline"
          prewarmFailed={adsPrewarmFailed}
        />
      }
      allowPendingResultsExit={canPlayAgain}
      currentPlayerDisplayName={currentPlayerDisplayName}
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
  );
}
