import { Clock, HelpCircle, Timer } from 'lucide-react';

function durationLabel(seconds: number): string {
  const minutes = Math.floor(seconds / 60);
  const remainder = seconds % 60;
  if (!minutes) return `${remainder}s`;
  return remainder ? `${minutes}m ${remainder}s` : `${minutes}m`;
}

export function QuizPlanSummary({
  closesAt,
  questionCount,
  timePerQuestionSeconds,
}: {
  closesAt: string;
  questionCount: number;
  timePerQuestionSeconds: number;
}) {
  const expectedPlay = durationLabel(questionCount * timePerQuestionSeconds);
  return (
    <aside
      aria-label="Quiz plan summary"
      className="rounded-xl border bg-muted/30 p-4 text-sm"
    >
      <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
        Quiz summary
      </p>
      <dl className="mt-3 grid grid-cols-3 gap-2">
        <div className="rounded-lg border bg-background/70 p-2.5">
          <dt className="flex items-center gap-1 text-[11px] text-muted-foreground">
            <HelpCircle className="size-3" aria-hidden="true" />
            Questions
          </dt>
          <dd className="mt-1 text-base font-semibold text-foreground">
            {questionCount}
          </dd>
        </div>
        <div className="rounded-lg border bg-background/70 p-2.5">
          <dt className="flex items-center gap-1 text-[11px] text-muted-foreground">
            <Timer className="size-3" aria-hidden="true" />
            Per Q
          </dt>
          <dd className="mt-1 text-base font-semibold text-foreground">
            {timePerQuestionSeconds}s
          </dd>
        </div>
        <div className="rounded-lg border bg-background/70 p-2.5">
          <dt className="flex items-center gap-1 text-[11px] text-muted-foreground">
            <Clock className="size-3" aria-hidden="true" />
            Play time
          </dt>
          <dd className="mt-1 text-base font-semibold text-foreground">
            {expectedPlay}
          </dd>
        </div>
      </dl>
      <p className="mt-3 text-xs text-muted-foreground">
        {questionCount} questions, {timePerQuestionSeconds} seconds each.
        Expected play: {expectedPlay}.
      </p>
      <p className="mt-1.5 text-xs text-muted-foreground">
        Universal close: {closesAt ? `${closesAt}.` : 'Set the launch window.'}{' '}
        New attempts require at least one full question timer remaining.
      </p>
    </aside>
  );
}
