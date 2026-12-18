import {
  getSuperQuizOfficialRules,
  SUPERQUIZ_ELIGIBILITY_SUMMARY,
  SUPERQUIZ_ENQUIRIES,
  SUPERQUIZ_FAQ,
  SUPERQUIZ_HOW_IT_WORKS_STEPS,
} from '@baci/shared/constants';
import { quizPanel } from './quiz-styles';

export function QuizGuideSection() {
  const rules = getSuperQuizOfficialRules();

  return (
    <section
      aria-labelledby="superquiz-guide-heading"
      className="grid gap-6 lg:grid-cols-[minmax(0,1.2fr)_minmax(0,0.9fr)]"
    >
      <div className={`${quizPanel} flex flex-col gap-5`}>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <span className="inline-flex items-center rounded-full border border-store-primary/30 bg-store-primary/10 px-3 py-1 text-[11px] font-bold uppercase tracking-wider text-store-primary">
              How it works
            </span>
            <h2
              id="superquiz-guide-heading"
              className="mt-2 text-2xl font-bold tracking-tight text-store-background-text"
            >
              How Santa&apos;s SuperQuiz works
            </h2>
          </div>
          <span className="inline-flex items-center rounded-full border border-dashed border-store-primary/40 bg-store-primary/5 px-3 py-1 text-xs font-semibold text-store-primary">
            Free • 18+ • No purchase
          </span>
        </div>

        <p className="text-sm leading-6 text-store-background-text/75">
          {SUPERQUIZ_ELIGIBILITY_SUMMARY}
        </p>

        <ol className="grid gap-3.5 sm:grid-cols-2">
          {SUPERQUIZ_HOW_IT_WORKS_STEPS.map((item) => (
            <li
              key={item.step}
              className="flex flex-col gap-2 rounded-2xl border-2 border-store-border bg-store-background p-4 shadow-[3px_3px_0_0_var(--store-border,rgba(0,0,0,0.12))]"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-bold uppercase tracking-wider text-store-primary">
                  Step 0{item.step}
                </span>
                <span
                  aria-hidden="true"
                  className="flex size-6 items-center justify-center rounded-full bg-store-primary text-xs font-bold text-store-primary-text"
                >
                  {item.step}
                </span>
              </div>
              <h3 className="text-sm font-bold text-store-background-text">
                {item.title}
              </h3>
              <p className="text-xs leading-5 text-store-background-text/75">
                {item.description}
              </p>
            </li>
          ))}
        </ol>
      </div>

      <div className="flex flex-col gap-4 rounded-2xl border-2 border-dashed border-store-primary/45 bg-(--ogabassey-surface-muted) p-5 sm:p-6">
        <div className="flex items-center justify-between gap-2 border-b border-dashed border-store-border pb-3">
          <div>
            <p className="text-[11px] font-bold uppercase tracking-wider text-store-primary">
              Fair play &amp; eligibility
            </p>
            <h2 className="mt-0.5 text-xl font-bold text-store-background-text">
              Official rules
            </h2>
          </div>
          <span className="rounded-lg border border-store-primary/30 bg-store-primary/10 px-2.5 py-1 text-[11px] font-bold uppercase tracking-wide text-store-primary">
            Verified
          </span>
        </div>

        <ol className="list-decimal space-y-3 pl-5 text-sm leading-6 text-store-background-text/80">
          {rules.map((rule) => (
            <li key={rule} className="marker:font-bold marker:text-store-primary">
              {rule}
            </li>
          ))}
        </ol>
        {SUPERQUIZ_FAQ.map(({ title, description }) => (
          <div key={title}>
            <h3 className="font-semibold text-store-background-text">
              {title}
            </h3>
            <p className="mt-1 text-sm leading-6 text-store-background-text/80">
              {description}
            </p>
          </div>
        ))}
        <a
          href={SUPERQUIZ_ENQUIRIES}
          className="font-semibold text-store-primary underline"
        >
          SuperQuiz enquiries
        </a>
      </div>
    </section>
  );
}
