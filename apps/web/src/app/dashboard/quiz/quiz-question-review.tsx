import { CheckCircle2 } from 'lucide-react';
import { cn } from '@/lib/utils';
import type { MerchantQuizGenerationResponse } from '@/schemas/quiz';

type ResultQuestion = MerchantQuizGenerationResponse['questions'][number];

export function QuestionReview({
  position,
  question,
}: {
  position: number;
  question: ResultQuestion;
}) {
  return (
    <article className="rounded-xl border bg-background/70 p-4 transition-colors hover:border-border/80">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
          {question.topic} - Question {position}
        </p>
        <span className="inline-flex size-6 items-center justify-center rounded-full bg-muted text-xs font-semibold text-muted-foreground">
          {position}
        </span>
      </div>
      <h3 className="mt-2.5 text-base font-semibold leading-snug text-foreground">
        {question.prompt}
      </h3>
      <ul className="mt-3 grid gap-2 text-sm">
        {question.options.map((option) => {
          const isCorrect = option.id === question.correctOptionId;
          return (
            <li
              key={option.id}
              className={cn(
                'flex items-center justify-between gap-2 rounded-lg border px-3 py-2',
                isCorrect
                  ? 'border-emerald-500/40 bg-emerald-500/10 font-semibold text-emerald-700 dark:text-emerald-300'
                  : 'border-border/60 bg-muted/20 text-muted-foreground'
              )}
            >
              <span className="min-w-0">
                {option.id}. {option.label}
              </span>
              {isCorrect ? (
                <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-emerald-600/15 px-2 py-0.5 text-[11px] font-semibold uppercase text-emerald-700 dark:text-emerald-300">
                  <CheckCircle2 className="size-3" aria-hidden="true" />
                  Correct
                </span>
              ) : null}
            </li>
          );
        })}
      </ul>
      <p className="mt-3 rounded-lg bg-muted/35 px-3 py-2 text-xs leading-relaxed text-muted-foreground">
        <span className="font-semibold text-foreground">Why: </span>
        {question.explanation}
      </p>
    </article>
  );
}
