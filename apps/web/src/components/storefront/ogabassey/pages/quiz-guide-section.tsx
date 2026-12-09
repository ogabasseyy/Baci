import {
  getSuperQuizOfficialRules,
  SUPERQUIZ_ELIGIBILITY_SUMMARY,
  SUPERQUIZ_HOW_IT_WORKS_STEPS,
} from '@baci/shared/constants';
import { quizPanel } from './quiz-styles';

export function QuizGuideSection() {
  const rules = getSuperQuizOfficialRules();

  return (
    <section
      aria-labelledby="superquiz-guide-heading"
      className="grid gap-6 lg:grid-cols-2"
    >
      <div className={quizPanel}>
        <p className="text-xs font-semibold uppercase tracking-wide text-store-primary">
          How it works
        </p>
        <h2
          id="superquiz-guide-heading"
          className="mt-1 text-xl font-bold text-store-background-text"
        >
          How Santa&apos;s SuperQuiz works
        </h2>
        <p className="mt-2 text-sm leading-6 text-store-background-text/75">
          {SUPERQUIZ_ELIGIBILITY_SUMMARY}
        </p>
        <ol className="mt-5 space-y-4">
          {SUPERQUIZ_HOW_IT_WORKS_STEPS.map((item) => (
            <li key={item.step} className="flex items-start gap-3">
              <span
                aria-hidden="true"
                className="flex size-7 shrink-0 items-center justify-center rounded-full bg-store-primary/10 text-xs font-bold text-store-primary"
              >
                {item.step}
              </span>
              <div>
                <h3 className="text-sm font-semibold text-store-background-text">
                  {item.title}
                </h3>
                <p className="mt-0.5 text-sm leading-5 text-store-background-text/75">
                  {item.description}
                </p>
              </div>
            </li>
          ))}
        </ol>
      </div>

      <div className={quizPanel}>
        <p className="text-xs font-semibold uppercase tracking-wide text-store-primary">
          Fair play &amp; eligibility
        </p>
        <h2 className="mt-1 text-xl font-bold text-store-background-text">
          Official rules
        </h2>
        <ol className="mt-4 list-decimal space-y-3 pl-5 text-sm leading-6 text-store-background-text/80">
          {rules.map((rule) => (
            <li key={rule}>{rule}</li>
          ))}
        </ol>
      </div>
    </section>
  );
}
