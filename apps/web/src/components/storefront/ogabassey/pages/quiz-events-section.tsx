'use client';

import { Clock3, Gift } from 'lucide-react';
import type { QuizEventResponse } from '@/schemas/quiz';
import { formatQuizDateRange } from './format-quiz-date-range';
import { getQuizStartButtonText } from './get-quiz-start-button-text';
import {
  quizPanel as panel,
  quizPrimaryButton as primaryButton,
} from './quiz-styles';

interface QuizEventsSectionProps {
  events: QuizEventResponse[];
  isStarting: boolean;
  onStart: (event: QuizEventResponse) => void;
}

export function QuizEventsSection({
  events,
  isStarting,
  onStart,
}: QuizEventsSectionProps) {
  if (events.length === 0) {
    return (
      <section className={panel}>
        <h2 className="text-lg font-semibold">No quiz events available.</h2>
      </section>
    );
  }

  return (
    <section
      aria-label="Available quiz events"
      className="grid gap-4 md:grid-cols-2"
    >
      {events.map((event) => {
        const disabled = isStarting || event.status !== 'open';
        const buttonText = getQuizStartButtonText(event, isStarting);
        return (
          <article key={event.id} className={panel}>
            <div className="flex items-start justify-between gap-4">
              <div>
                <h2 className="text-lg font-semibold">{event.title}</h2>
                <p className="mt-2 flex items-center gap-2 text-sm font-medium text-store-background-text/85">
                  <Gift
                    aria-hidden="true"
                    className="size-4 shrink-0 text-store-primary"
                  />
                  {event.prizeName}
                </p>
              </div>
              <span className="rounded-full bg-store-primary/10 px-3 py-1 text-xs font-semibold capitalize text-store-primary">
                {event.status}
              </span>
            </div>
            <p className="mt-4 flex items-start gap-2 text-sm leading-6 text-store-background-text/75">
              <Clock3 aria-hidden="true" className="mt-1 size-4 shrink-0" />
              <span>
                {event.questionCount} questions. {formatQuizDateRange(event)}.
              </span>
            </p>
            <button
              type="button"
              disabled={disabled}
              aria-label={`${buttonText} for ${event.title}`}
              onClick={() => onStart(event)}
              className={`mt-5 w-full ${primaryButton}`}
            >
              {buttonText}
            </button>
          </article>
        );
      })}
    </section>
  );
}
