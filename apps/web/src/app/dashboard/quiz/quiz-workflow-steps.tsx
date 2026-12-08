import { cn } from '@/lib/utils';

const QUIZ_WORKFLOW_STEPS = [
  { id: 1, label: 'Configure' },
  { id: 2, label: 'Review answers' },
  { id: 3, label: 'Launch' },
] as const;

export function QuizWorkflowSteps({ currentStep }: { currentStep: 1 | 2 | 3 }) {
  return (
    <ol
      aria-label="Quiz workflow steps"
      className="flex flex-wrap items-center gap-2"
    >
      {QUIZ_WORKFLOW_STEPS.map((step) => {
        const isComplete = currentStep > step.id;
        const isCurrent = currentStep === step.id;
        return (
          <li
            aria-current={isCurrent ? 'step' : undefined}
            key={step.id}
            className={cn(
              'inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-medium',
              isComplete &&
                'border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300',
              isCurrent &&
                'border-primary/40 bg-primary/10 font-semibold text-primary',
              !isComplete &&
                !isCurrent &&
                'border-border bg-muted/40 text-muted-foreground'
            )}
          >
            <span className="font-semibold">{step.id}.</span>
            {step.label}
          </li>
        );
      })}
    </ol>
  );
}
