'use client';

import { Loader2, ShieldCheck, Sparkles } from 'lucide-react';
import { QuizPlanSummary } from './quiz-plan-summary';

export function QuizAuthoringSidebar({
  canSubmit,
  closesAt,
  isGenerating,
  questionCount,
  timePerQuestionSeconds,
  timingValid,
}: {
  canSubmit: boolean;
  closesAt: string;
  isGenerating: boolean;
  questionCount: number;
  timePerQuestionSeconds: number;
  timingValid: boolean;
}) {
  return (
    <div className="flex flex-col gap-4 rounded-xl border bg-card p-5 shadow-sm lg:sticky lg:top-6">
      <QuizPlanSummary
        closesAt={closesAt}
        questionCount={questionCount}
        timePerQuestionSeconds={timePerQuestionSeconds}
      />
      <div className="flex items-start gap-2.5 rounded-lg border bg-muted/25 p-3 text-xs leading-relaxed text-muted-foreground">
        <ShieldCheck
          className="mt-0.5 size-4 shrink-0 text-muted-foreground"
          aria-hidden="true"
        />
        <p>
          Test mode is safe for invited testers and never awards the product.
          Live mode stays locked until production prize approval and compliance
          checks pass.
        </p>
      </div>
      {!timingValid ? (
        <p
          className="rounded-lg border border-destructive/30 bg-destructive/10 p-3 text-sm text-destructive"
          role="alert"
        >
          Universal end must be after the scheduled start and inside the allowed
          window for this quiz.
        </p>
      ) : null}
      <button
        className="inline-flex h-11 w-full items-center justify-center gap-2 rounded-lg bg-primary px-4 text-sm font-semibold text-primary-foreground shadow-sm transition-opacity hover:opacity-95 disabled:opacity-60"
        disabled={!canSubmit}
        type="submit"
      >
        {isGenerating ? (
          <Loader2 className="size-4 animate-spin" />
        ) : (
          <Sparkles className="size-4" />
        )}
        Generate draft
      </button>
    </div>
  );
}
