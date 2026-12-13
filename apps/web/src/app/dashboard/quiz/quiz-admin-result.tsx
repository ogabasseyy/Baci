'use client';

import {
  CalendarCheck,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  FileEdit,
  Rocket,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { cn } from '@/lib/utils';
import type {
  MerchantQuizActivationInput,
  MerchantQuizGenerationResponse,
} from '@/schemas/quiz';
import type {
  QuizDraftConfiguration,
  QuizEdgeLaunchOptions,
  QuizLaunchInput,
} from './quiz-admin-actions';
import { isQuizAuthoringWindowAllowed } from './quiz-authoring-window-allowed';
import { QuizLaunchDialog } from './quiz-launch-dialog';
import { QuestionReview } from './quiz-question-review';

type AnswerKeyReview = MerchantQuizActivationInput['answerKeyReview'];

export function QuizAdminResult({
  activationError = null,
  configuration,
  isActivating = false,
  onActivate,
  result,
}: {
  activationError?: string | null;
  configuration: QuizDraftConfiguration;
  isActivating?: boolean;
  onActivate?: (
    answerKeyReview: AnswerKeyReview,
    regulatoryCompliance?: QuizLaunchInput['regulatoryCompliance'],
    edgeOptions?: QuizEdgeLaunchOptions
  ) => void;
  result: MerchantQuizGenerationResponse;
}) {
  const [hasReviewed, setHasReviewed] = useState(false);
  const [showDialog, setShowDialog] = useState(false);
  const [showLaunchedQuestions, setShowLaunchedQuestions] = useState(false);
  const previousEventId = useRef(result.event.id);
  const isLaunched =
    result.event.status === 'active' || result.event.status === 'scheduled';
  useEffect(() => {
    if (previousEventId.current === result.event.id) return;
    previousEventId.current = result.event.id;
    setHasReviewed(false);
    setShowDialog(false);
    setShowLaunchedQuestions(false);
  }, [result.event.id]);
  useEffect(() => {
    if (isLaunched) setShowDialog(false);
  }, [isLaunched]);
  const questions = result.questions.map((question, index) => ({
    key: `${question.topic}:${question.prompt}:${index}`,
    position: index + 1,
    question,
  }));
  const answerKeyReview = {
    questions: questions.map(({ position, question }) => ({
      correctOptionId: question.correctOptionId,
      position,
    })),
  };
  const launchWindowCoversGenerated = isQuizAuthoringWindowAllowed({
    liveWindowMinutes: configuration.liveWindowMinutes,
    mode: configuration.mode,
    questionCount: questions.length,
    scheduledEnd: configuration.scheduledEnd,
    scheduledStart: configuration.scheduledStart,
    timePerQuestionSeconds: configuration.timePerQuestionSeconds,
    timingKind: configuration.timingKind,
  });
  const showQuestionDeck = !isLaunched || showLaunchedQuestions;

  return (
    <section
      className={cn(
        'rounded-xl border bg-card p-5 shadow-sm sm:p-6',
        isLaunched && 'border-emerald-500/40 bg-emerald-500/[0.02]'
      )}
    >
      <div className="flex flex-wrap items-start justify-between gap-4 border-b pb-4">
        <div className="flex flex-col gap-1.5">
          <div className="flex flex-wrap items-center gap-2">
            <span
              className={cn(
                'inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-semibold',
                isLaunched
                  ? 'border-emerald-500/30 bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                  : 'border-amber-500/30 bg-amber-500/15 text-amber-700 dark:text-amber-300'
              )}
            >
              {isLaunched ? (
                <CalendarCheck className="size-3.5" aria-hidden="true" />
              ) : (
                <FileEdit className="size-3.5" aria-hidden="true" />
              )}
              {isLaunched ? 'Quiz launched' : 'Draft saved'}
            </span>
            <span className="rounded-full border bg-muted/60 px-2.5 py-0.5 text-xs font-medium text-muted-foreground">
              Status: {result.event.status}
            </span>
          </div>
          <h2 className="mt-1 text-xl font-semibold tracking-tight">
            {result.event.title}
          </h2>
          {!isLaunched ? (
            <p className="text-sm text-muted-foreground">
              Review every answer marked <strong>Correct</strong>, then launch
              the quiz.
            </p>
          ) : null}
        </div>
        {isLaunched ? (
          <button
            aria-expanded={showLaunchedQuestions}
            className="inline-flex h-9 items-center gap-1.5 rounded-lg border bg-background px-3 text-xs font-medium text-muted-foreground hover:text-foreground"
            onClick={() => setShowLaunchedQuestions((open) => !open)}
            type="button"
          >
            {showLaunchedQuestions ? 'Hide questions' : 'Inspect questions'}
            {showLaunchedQuestions ? (
              <ChevronUp className="size-3.5" aria-hidden="true" />
            ) : (
              <ChevronDown className="size-3.5" aria-hidden="true" />
            )}
          </button>
        ) : null}
      </div>

      {isLaunched ? (
        <div className="mt-4 flex items-start gap-2.5 rounded-lg border border-emerald-500/30 bg-emerald-500/10 p-3.5 text-sm font-medium text-emerald-700 dark:text-emerald-300">
          <CheckCircle2 className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
          <p>
            {result.event.status === 'scheduled'
              ? 'This quiz is scheduled and will open at its universal start time.'
              : 'This quiz is active and accepting eligible players.'}
          </p>
        </div>
      ) : null}

      <p className="mt-4 text-sm font-semibold">
        {isLaunched ? 'Questions' : 'Questions to review'}: {questions.length}
      </p>

      {showQuestionDeck ? (
        <div className="mt-3 grid gap-3 rounded-xl border bg-muted/15 p-3 md:max-h-[34rem] md:overflow-y-auto">
          {questions.map(({ key, position, question }) => (
            <QuestionReview key={key} position={position} question={question} />
          ))}
        </div>
      ) : null}

      {!isLaunched ? (
        <div className="mt-5 flex flex-col gap-3 rounded-xl border bg-muted/25 p-4">
          <label className="flex cursor-pointer items-start gap-2.5 text-sm font-medium">
            <input
              checked={hasReviewed}
              className="mt-0.5 size-4 rounded border-border"
              onChange={(event) => setHasReviewed(event.target.checked)}
              type="checkbox"
            />
            <span>
              I reviewed every correct answer and approve launching this quiz.
            </span>
          </label>
          {activationError && !showDialog ? (
            <p
              className="rounded-lg border border-destructive/30 bg-destructive/10 p-3 text-sm text-destructive"
              role="alert"
            >
              {activationError}
            </p>
          ) : null}
          {!launchWindowCoversGenerated ? (
            <p
              className="rounded-lg border border-destructive/30 bg-destructive/10 p-3 text-sm text-destructive"
              role="alert"
            >
              The {questions.length} generated questions do not fit the
              configured launch window. Update the timing and generate again.
            </p>
          ) : null}
          <div className="pt-1">
            <button
              className="inline-flex h-11 w-full items-center justify-center gap-2 rounded-lg bg-primary px-5 text-sm font-semibold text-primary-foreground shadow-sm transition-opacity hover:opacity-95 disabled:opacity-60 sm:w-fit"
              disabled={
                !hasReviewed ||
                isActivating ||
                !onActivate ||
                !launchWindowCoversGenerated
              }
              onClick={() => setShowDialog(true)}
              type="button"
            >
              <Rocket className="size-4" aria-hidden="true" />
              Launch quiz
            </button>
          </div>
        </div>
      ) : null}

      {showDialog && !isLaunched ? (
        <QuizLaunchDialog
          activationError={activationError}
          answerKeyReview={answerKeyReview}
          configuration={configuration}
          isLaunching={isActivating}
          onCancel={() => setShowDialog(false)}
          onConfirm={(review, regulatoryCompliance, edgeOptions) =>
            edgeOptions
              ? onActivate?.(review, regulatoryCompliance, edgeOptions)
              : onActivate?.(review, regulatoryCompliance)
          }
        />
      ) : null}
    </section>
  );
}
