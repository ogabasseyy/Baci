'use client';

import { getQuizLaunchPolicy } from '@baci/shared/constants';
import { Sparkles } from 'lucide-react';
import { useState } from 'react';
import type { MerchantQuizGenerationResponse } from '@/schemas/quiz';
import type { QuizDashboardEvent } from '@/schemas/quiz-dashboard-event';
import type { QuizPrizeProduct } from '@/schemas/quiz-prize-product';
import {
  activateQuizEvent,
  generateQuizDraft,
  type QuizAnswerKeyReview,
  type QuizDraftConfiguration,
  type QuizEdgeLaunchOptions,
  type QuizLaunchInput,
} from './quiz-admin-actions';
import { QuizAdminResult } from './quiz-admin-result';
import { QuizAuthoringForm } from './quiz-authoring-form';
import { resyncQuizAuthoringScheduledEnd } from './quiz-authoring-scheduled-end';
import { quizDatetimeLocalToIso } from './quiz-datetime-local';
import { suggestedQuizDuration } from './quiz-duration';
import { QuizEventsOverview } from './quiz-events-overview';
import { QuizPartialNotice } from './quiz-partial-notice';
import { QuizWorkflowSteps } from './quiz-workflow-steps';

export function QuizAdminClient({
  initialEvents = [],
  initialEventsError = null,
  initialNextCursor = null,
  initialPrizeProducts,
  initialPrizeProductsError = null,
}: {
  initialEvents?: QuizDashboardEvent[];
  initialEventsError?: string | null;
  initialNextCursor?: string | null;
  initialPrizeProducts: QuizPrizeProduct[];
  initialPrizeProductsError?: string | null;
}) {
  const [events, setEvents] = useState<QuizDashboardEvent[]>(initialEvents);
  const [result, setResult] = useState<MerchantQuizGenerationResponse | null>(
    null
  );
  const [configuration, setConfiguration] =
    useState<QuizDraftConfiguration | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [partialNotice, setPartialNotice] = useState<string | null>(null);
  const [activationError, setActivationError] = useState<string | null>(null);
  const [isGenerating, setIsGenerating] = useState(false);
  const [isActivating, setIsActivating] = useState(false);

  const isLaunched =
    result?.event.status === 'active' || result?.event.status === 'scheduled';
  const currentStep = isLaunched ? 3 : result ? 2 : 1;

  const generate = (next: QuizDraftConfiguration) => {
    setError(null);
    setPartialNotice(null);
    setActivationError(null);
    setResult(null);
    setConfiguration(next);
    setIsGenerating(true);
    generateQuizDraft({
      ...(next.audioTitle ? { audioTitle: next.audioTitle } : {}),
      ...(next.audioUrl ? { audioUrl: next.audioUrl } : {}),
      ...(next.customQuestions?.length
        ? { customQuestions: next.customQuestions }
        : {}),
      difficulty: next.difficulty,
      mode: next.mode,
      prizeProduct: next.prizeProduct,
      questionCountPerTopic: next.questionCountPerTopic,
      ...(next.sponsorLogoUrl ? { sponsorLogoUrl: next.sponsorLogoUrl } : {}),
      ...(next.sponsorName ? { sponsorName: next.sponsorName } : {}),
      ...(next.sponsorProductSlug
        ? { sponsorProductSlug: next.sponsorProductSlug }
        : {}),
      ...(next.sponsorTagline ? { sponsorTagline: next.sponsorTagline } : {}),
      ...(next.studyNotes?.length ? { studyNotes: next.studyNotes } : {}),
      timeLimitSeconds: next.timePerQuestionSeconds,
      ...(next.timerMode ? { timerMode: next.timerMode } : {}),
      title: next.title,
      topics: next.topics,
    })
      .then((draft) => {
        setResult(draft);
        if (draft.missingCount) {
          const requested = draft.questions.length + draft.missingCount;
          setPartialNotice(
            `Generated ${draft.questions.length} of ${requested} questions. Review this draft, or generate a new draft to try again.`
          );
        }
        const actualCount = draft.questions.length;
        const requestedCount =
          next.topics.length * next.questionCountPerTopic +
          (next.customQuestions?.length ?? 0);
        if (next.timingKind === 'immediate' && !next.windowTouched) {
          setConfiguration({
            ...next,
            liveWindowMinutes:
              suggestedQuizDuration(
                next.mode,
                actualCount,
                next.timePerQuestionSeconds
              ) / 60,
          });
        }
        if (
          next.timingKind === 'scheduled' &&
          !next.endTouched &&
          actualCount !== requestedCount
        ) {
          const resynced = resyncQuizAuthoringScheduledEnd({
            mode: next.mode,
            questionCount: actualCount,
            scheduledStart: next.scheduledStart,
            timePerQuestionSeconds: next.timePerQuestionSeconds,
          });
          if (resynced && resynced !== next.scheduledEnd) {
            setConfiguration({ ...next, scheduledEnd: resynced });
          }
        }
      })
      .catch((cause: unknown) => {
        setConfiguration(null);
        setError(
          cause instanceof Error
            ? cause.message
            : 'Failed to generate quiz draft'
        );
      })
      .finally(() => setIsGenerating(false));
  };

  const activate = (
    answerKeyReview: QuizAnswerKeyReview,
    regulatoryCompliance?: QuizLaunchInput['regulatoryCompliance'],
    edgeOptions?: QuizEdgeLaunchOptions
  ) => {
    if (!result || !configuration) return;
    const eventId = result.event.id;
    const launchPolicy = getQuizLaunchPolicy(configuration.mode);
    setActivationError(null);
    let timing:
      | { kind: 'immediate'; liveWindowSeconds: number }
      | { kind: 'scheduled'; startsAt: string; endsAt: string };
    if (configuration.timingKind === 'scheduled') {
      const startsAt = quizDatetimeLocalToIso(
        configuration.scheduledStart,
        launchPolicy.timeZone
      );
      const endsAt = quizDatetimeLocalToIso(
        configuration.scheduledEnd,
        launchPolicy.timeZone
      );
      if (
        !startsAt ||
        !endsAt ||
        Date.parse(startsAt) <= Date.now() ||
        Date.parse(endsAt) <= Date.parse(startsAt)
      ) {
        setActivationError(
          'Choose a valid future start and an end time after it.'
        );
        return;
      }
      timing = {
        endsAt,
        kind: 'scheduled',
        startsAt,
      };
    } else {
      timing = {
        kind: 'immediate',
        liveWindowSeconds: Math.round(configuration.liveWindowMinutes * 60),
      };
    }
    const requestedAtMs = Date.now();
    setIsActivating(true);
    activateQuizEvent(eventId, answerKeyReview, {
      ...(edgeOptions?.backendMode === 'edge_rooms'
        ? {
            backendMode: 'edge_rooms' as const,
            ...(edgeOptions.edgeRoomCount
              ? { edgeRoomCount: edgeOptions.edgeRoomCount }
              : {}),
          }
        : {}),
      maxAttempts:
        configuration.mode === 'live'
          ? launchPolicy.maxAttempts
          : (edgeOptions?.maxAttempts ?? 1),
      mode: configuration.mode,
      ...(regulatoryCompliance ? { regulatoryCompliance } : {}),
      rulesVersion: launchPolicy.rulesVersion,
      timePerQuestionSeconds: configuration.timePerQuestionSeconds,
      ...(configuration.timerMode
        ? { timerMode: configuration.timerMode }
        : {}),
      timeZone: launchPolicy.timeZone,
      timing,
      variantsPerQuestion: launchPolicy.variantsPerQuestion,
    })
      .then((data) => {
        setResult((current) =>
          current?.event.id === eventId
            ? { ...current, event: data.event }
            : current
        );
        const nowIso = new Date().toISOString();
        const launchedEvent: QuizDashboardEvent = {
          backendMode:
            edgeOptions?.backendMode === 'edge_rooms'
              ? 'edge_rooms'
              : 'postgres',
          endsAt:
            timing.kind === 'scheduled'
              ? timing.endsAt
              : new Date(
                  requestedAtMs + timing.liveWindowSeconds * 1000
                ).toISOString(),
          id: data.event.id,
          mode: configuration.mode,
          questionCount: result.questions.length,
          startsAt:
            timing.kind === 'scheduled'
              ? timing.startsAt
              : new Date(requestedAtMs).toISOString(),
          status: data.event.status,
          timePerQuestionSeconds: configuration.timePerQuestionSeconds,
          timeZone: launchPolicy.timeZone,
          title: data.event.title,
          updatedAt: nowIso,
        };
        setEvents((current) => [
          launchedEvent,
          ...current.filter((item) => item.id !== launchedEvent.id),
        ]);
      })
      .catch((cause: unknown) =>
        setActivationError(
          cause instanceof Error ? cause.message : 'Failed to launch quiz'
        )
      )
      .finally(() => setIsActivating(false));
  };

  return (
    <div className="mx-auto flex max-w-6xl flex-col gap-6 pb-8">
      <header className="flex flex-col gap-4 rounded-xl border bg-card p-5 shadow-sm sm:flex-row sm:items-center sm:justify-between sm:p-6">
        <div className="space-y-1">
          <p className="inline-flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-primary">
            <Sparkles className="size-3.5" aria-hidden="true" />
            AI quiz generator
          </p>
          <h1 className="text-2xl font-bold tracking-tight sm:text-3xl">
            Quiz
          </h1>
          <p className="text-sm text-muted-foreground">
            Create a draft, review every answer, then launch or schedule the
            quiz.
          </p>
        </div>

        <QuizWorkflowSteps currentStep={currentStep} />
      </header>

      <QuizEventsOverview error={initialEventsError} events={events} />

      {result && configuration && isLaunched ? (
        <QuizAdminResult
          activationError={activationError}
          configuration={configuration}
          isActivating={isActivating}
          onActivate={activate}
          result={result}
        />
      ) : null}

      <QuizAuthoringForm
        disabled={isActivating}
        initialError={initialPrizeProductsError}
        initialNextCursor={initialNextCursor}
        initialProducts={initialPrizeProducts}
        isGenerating={isGenerating}
        onGenerate={generate}
      />

      {error ? (
        <p
          className="rounded-xl border border-destructive/30 bg-destructive/10 p-4 text-sm text-destructive"
          role="alert"
        >
          {error}
        </p>
      ) : null}

      <QuizPartialNotice message={partialNotice} />

      {result && configuration && !isLaunched ? (
        <QuizAdminResult
          activationError={activationError}
          configuration={configuration}
          isActivating={isActivating}
          onActivate={activate}
          result={result}
        />
      ) : null}
    </div>
  );
}
