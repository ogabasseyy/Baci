import { useEffect } from 'react';
import { View } from 'react-native';
import { useShallow } from 'zustand/react/shallow';
import { createLogger } from '@/lib/logger';
import { prepareQuizMobileAds } from '@/services/prepare-quiz-mobile-ads';
import { fetchQuizEvents, submitQuizAnswer } from '@/services/quiz';
import { submitQuizAnswerV2 } from '@/services/quiz-attempts';
import { useAuthStore } from '@/stores/auth-store';
import { useQuizStore } from '@/stores/quiz-store';
import { createQuizV2LifecycleHandlers } from './create-quiz-v2-lifecycle-handlers';
import { QuizEventsList } from './QuizEventsList';
import { QuizGameplayAdFooter } from './QuizGameplayAdFooter';
import { QuizGameplayScrollView } from './QuizGameplayScrollView';
import { QuizLiveQuestionCard } from './QuizLiveQuestionCard';
import { createQuizLobbyStyles } from './QuizLobby.styles';
import { QuizMusicPlayer } from './QuizMusicPlayer';
import { QuizQuestionCard } from './QuizQuestionCard';
import { QuizResultRoute } from './QuizResultRoute';
import { createQuizStyles } from './QuizScreen.styles';
import type { QuizScreenProps } from './QuizScreen.types';
import {
  getQuizErrorMessage,
  isQuizRecoveryCurrent,
  shouldShowEventList,
} from './QuizScreen.utils';
import { QuizScreenFeedback } from './QuizScreenFeedback';
import { QuizScreenModals } from './QuizScreenModals';
import { createQuizAnswerHandlers } from './quiz-answer-handlers';
import { QUIZ_STAGE_COLORS } from './quiz-stage-colors';
import { useQuizMusicState } from './use-quiz-music-state';
import { useQuizQuestionTimer } from './use-quiz-question-timer';
import { useQuizResultPolling } from './use-quiz-result-polling';
import { useQuizAccountChangeReset } from './useQuizAccountChangeReset';
import { useQuizFinalResultRefresh } from './useQuizFinalResultRefresh';
import { useQuizLobbyNavigation } from './useQuizLobbyNavigation';
import { useQuizLobbyRefresh } from './useQuizLobbyRefresh';
import { useQuizPersistedRecovery } from './useQuizPersistedRecovery';
import { useQuizStartFlow } from './useQuizStartFlow';

const log = createLogger('Quiz');
export function QuizScreen({
  backHandlerRef,
  integrityTier = 'basic',
  locale,
  onSignIn,
}: QuizScreenProps = {}) {
  const styles = createQuizStyles(QUIZ_STAGE_COLORS);
  const {
    status,
    events,
    attempt,
    v2Attempt,
    v2LifecycleStatus,
    v2Result,
    expiryRetryable,
    lockedOptionId,
    attemptIntegrityTier,
    selectedOptionId,
    result,
    error,
    terminalContext,
    loadEvents,
    recoverEvent,
    startEvent,
    startEventV2,
    lockAndSubmitAnswer,
    selectAnswer,
    setError,
    submitSelectedAnswer,
    forfeitAnswer,
    expireActiveEvent,
    retryLockedAnswer,
    reset,
    setV2Result,
  } = useQuizStore(
    useShallow((state) => ({
      status: state.status,
      events: state.events,
      attempt: state.attempt,
      v2Attempt: state.v2Attempt,
      v2LifecycleStatus: state.v2LifecycleStatus,
      v2Result: state.v2Result,
      expiryRetryable: state.expiryRetryable,
      lockedOptionId: state.lockedOptionId,
      attemptIntegrityTier: state.attemptIntegrityTier,
      selectedOptionId: state.selectedOptionId,
      result: state.result,
      error: state.error,
      terminalContext: state.terminalContext,
      loadEvents: state.loadEvents,
      recoverEvent: state.recoverEvent,
      startEvent: state.startEvent,
      startEventV2: state.startEventV2,
      lockAndSubmitAnswer: state.lockAndSubmitAnswer,
      selectAnswer: state.selectAnswer,
      setError: state.setError,
      submitSelectedAnswer: state.submitSelectedAnswer,
      forfeitAnswer: state.forfeitAnswer,
      expireActiveEvent: state.expireActiveEvent,
      retryLockedAnswer: state.retryLockedAnswer,
      reset: state.reset,
      setV2Result: state.setV2Result,
    }))
  );
  const authUserId = useAuthStore((state) => state.user?.id ?? null);
  useQuizAccountChangeReset();
  useQuizLobbyRefresh({ authUserId });
  const { allowRecovery, dismissRecovery, retryRecovery } =
    useQuizPersistedRecovery({
      canRecover: (id) => isQuizRecoveryCurrent(useQuizStore.getState(), id),
      enabled: status === 'ready',
      recoverEvent,
      userId: authUserId,
    });
  const lobbyNavigation = useQuizLobbyNavigation({
    backHandlerRef,
    dismissRecovery,
    userId: authUserId,
  });
  const resultReadContext = {
    attemptId: terminalContext?.attemptId ?? null,
    eventId: terminalContext?.eventId ?? v2Attempt?.eventId ?? null,
    expectedUserId: authUserId,
    getCurrentUserId: () => useAuthStore.getState().user?.id ?? null,
    onResult: setV2Result,
  };
  useQuizResultPolling({
    ...resultReadContext,
    backendMode:
      events.find((e) => e.id === resultReadContext.eventId)?.backendMode ??
      v2Attempt?.backendMode ??
      'postgres',
    enabled: status === 'result' && v2LifecycleStatus === 'pending_results',
  });
  useQuizFinalResultRefresh({
    ...resultReadContext,
    enabled: status === 'result' && v2LifecycleStatus === 'final',
  });
  useEffect(() => {
    let mounted = true;
    if (status === 'idle') {
      loadEvents(authUserId ? fetchQuizEvents : async () => []).catch((err) => {
        log.warn('Failed to load quiz events', err);
        if (mounted) setError(getQuizErrorMessage(err, 'Quiz action failed'));
      });
    }
    return () => {
      mounted = false;
    };
  }, [authUserId, loadEvents, setError, status]);
  const { adsPrewarmFailed, dobGate, requestStart, usernameGate } =
    useQuizStartFlow({
      events,
      integrityTier,
      onAdsConsentBlocked: () =>
        setError('Finish the ad consent prompt, then try again.'),
      onStartSettled: allowRecovery,
      prepareQuizMobileAds,
      startEvent,
      startEventV2: async (context, starter) => {
        if (!context.userId) {
          setError('Your session changed. Please try again.');
          return;
        }
        await startEventV2({ ...context, userId: context.userId }, starter);
      },
    });
  const { handleSubmit, handleTimeExpired, handleV2Answer } =
    createQuizAnswerHandlers({
      attempt,
      attemptIntegrityTier,
      forfeitAnswer,
      getErrorMessage: getQuizErrorMessage,
      getUserId: () => useAuthStore.getState().user?.id,
      lockAndSubmitAnswer,
      logSubmitFailure: (error) =>
        log.warn('Failed to submit quiz answer', error),
      selectedOptionId,
      setError,
      status,
      submitLegacyAnswer: submitQuizAnswer,
      submitSelectedAnswer,
      submitV2Answer: submitQuizAnswerV2,
      v2Attempt,
    });
  const activeV2Event = events.find((e) => e.id === v2Attempt?.eventId);
  const { handleExpire, handleRetry } = createQuizV2LifecycleHandlers({
    attempt: v2Attempt,
    backendMode: activeV2Event?.backendMode,
    expire: expireActiveEvent,
    lockedOptionId,
    retry: retryLockedAnswer,
    userId: useAuthStore.getState().user?.id,
  });
  const { remainingSeconds } = useQuizQuestionTimer({
    questionId: attempt?.question.id ?? null,
    timeLimitSeconds: attempt?.question.timeLimitSeconds ?? 0,
    deadlineAt: attempt?.question.deadlineAt,
    isActive: status === 'question',
    hasSelection: selectedOptionId !== null,
    onExpire: handleTimeExpired,
  });
  const music = useQuizMusicState({
    eventEndsAt: v2Attempt?.eventEndsAt ?? terminalContext?.eventEndsAt,
    hasActiveAttempt: Boolean(v2Attempt),
    lifecycle: v2LifecycleStatus,
    serverNow: v2Attempt?.serverNow ?? terminalContext?.serverNow,
    status,
  });
  const refreshEvents = () =>
    loadEvents(authUserId ? fetchQuizEvents : async () => []);
  return (
    <View style={styles.screen}>
      <QuizScreenFeedback
        status={status}
        error={error}
        isDobGateVisible={dobGate.isGateVisible}
        onRetry={() => void refreshEvents().then(retryRecovery)}
        primaryColor={QUIZ_STAGE_COLORS.primary}
        styles={styles}
      />
      {!error && shouldShowEventList(status) ? (
        <QuizEventsList
          events={events}
          fetchEvents={authUserId ? fetchQuizEvents : undefined}
          isStarting={status === 'starting'}
          isSignedIn={authUserId !== null}
          locale={locale}
          onStart={requestStart}
          onEventsUpdated={(nextEvents) =>
            useQuizStore.setState({ events: nextEvents })
          }
          onRefresh={refreshEvents}
          onSignIn={onSignIn}
          {...lobbyNavigation}
          serverNow={v2Attempt?.serverNow}
          styles={createQuizLobbyStyles(QUIZ_STAGE_COLORS)}
        />
      ) : null}
      {(status === 'question' || status === 'submitting') && attempt ? (
        <QuizGameplayScrollView topKey={attempt.question.id} styles={styles}>
          <QuizMusicPlayer />
          <QuizQuestionCard
            attempt={attempt}
            isSubmitting={status === 'submitting'}
            onSelectAnswer={selectAnswer}
            onSubmit={() => void handleSubmit()}
            remainingSeconds={remainingSeconds}
            selectedOptionId={selectedOptionId}
            styles={styles}
          />
        </QuizGameplayScrollView>
      ) : null}
      {music.shouldPlay ? (
        <View style={styles.musicContainer}>
          <QuizMusicPlayer
            customTrack={
              activeV2Event?.audioUrl
                ? {
                    title:
                      activeV2Event.audioTitle ??
                      activeV2Event.sponsorName ??
                      'Sponsor Jingle',
                    url: activeV2Event.audioUrl,
                  }
                : null
            }
            gameEndsIn={music.gameEndsIn}
          />
        </View>
      ) : null}
      {(status === 'question' || status === 'submitting') && v2Attempt ? (
        <QuizGameplayScrollView topKey={v2Attempt.question?.id} styles={styles}>
          <QuizLiveQuestionCard
            attempt={v2Attempt}
            isSubmitting={status === 'submitting'}
            lockedOptionId={lockedOptionId}
            onAnswer={handleV2Answer}
            onEventExpire={handleExpire}
            onRetryEventExpire={handleExpire}
            onRetryLockedAnswer={handleRetry}
            expiryRetryable={expiryRetryable}
            sponsorLogoUrl={activeV2Event?.sponsorLogoUrl}
            sponsorName={activeV2Event?.sponsorName}
            styles={styles}
            timerMode={activeV2Event?.timerMode}
          />
        </QuizGameplayScrollView>
      ) : null}
      {status === 'result' ? (
        <QuizResultRoute
          adsPrewarmFailed={adsPrewarmFailed}
          backHandlerRef={backHandlerRef}
          dismissRecovery={dismissRecovery}
          events={events}
          expectedUserId={authUserId}
          getCurrentUserId={() => useAuthStore.getState().user?.id ?? null}
          lifecycle={v2LifecycleStatus}
          onReset={reset}
          onRetryRecovery={retryRecovery}
          result={result}
          styles={styles}
          terminalContext={terminalContext}
          v2Result={v2Result}
        />
      ) : null}
      <QuizGameplayAdFooter
        active={status === 'question' || status === 'submitting'}
        prewarmFailed={adsPrewarmFailed}
      />
      <QuizScreenModals dobGate={dobGate} usernameGate={usernameGate} />
    </View>
  );
}
