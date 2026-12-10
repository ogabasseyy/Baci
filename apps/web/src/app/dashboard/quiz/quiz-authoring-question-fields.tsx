'use client';

import type { QuizTimerMode } from '@baci/shared/schemas';
import { Layers } from 'lucide-react';
import { clampNumberInput } from './quiz-admin-actions';
import { QuizTopicInput } from './quiz-topic-input';

interface QuizAuthoringQuestionFieldsProps {
  disabled: boolean;
  perTopic: string;
  time: string;
  timerMode: QuizTimerMode;
  topics: string[];
  onPerTopicChange: (value: string) => void;
  onTimeChange: (value: string) => void;
  onTimerModeChange: (value: QuizTimerMode) => void;
  onTopicsChange: (topics: string[]) => void;
}

export function QuizAuthoringQuestionFields({
  disabled,
  perTopic,
  time,
  timerMode,
  topics,
  onPerTopicChange,
  onTimeChange,
  onTimerModeChange,
  onTopicsChange,
}: QuizAuthoringQuestionFieldsProps) {
  return (
    <section className="space-y-4 border-t pt-5">
      <div className="flex items-center gap-2 border-b pb-3">
        <Layers className="size-4 text-primary" aria-hidden="true" />
        <h2 className="text-sm font-semibold">Questions &amp; Topics</h2>
      </div>
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        <QuizTopicInput
          disabled={disabled}
          onChange={onTopicsChange}
          topics={topics}
        />
        <label className="grid gap-2 text-sm font-medium">
          Questions per topic
          <input
            className="h-11 min-w-0 rounded-lg border bg-background px-3 text-base md:text-sm"
            min={1}
            max={20}
            type="number"
            value={perTopic}
            onBlur={() => onPerTopicChange(clampNumberInput(perTopic, 1, 20))}
            onChange={(event) => onPerTopicChange(event.target.value)}
          />
        </label>
        <label className="grid gap-2 text-sm font-medium">
          Question timer
          <select
            className="h-11 min-w-0 rounded-lg border bg-background px-3 text-base md:text-sm"
            value={timerMode}
            onChange={(event) =>
              onTimerModeChange(
                event.target.value === 'total_time_only'
                  ? 'total_time_only'
                  : 'per_question'
              )
            }
          >
            <option value="per_question">
              Per question — countdown on each question
            </option>
            <option value="total_time_only">
              Total time only — shared round countdown (Edge Rooms)
            </option>
          </select>
        </label>
        <label className="grid gap-2 text-sm font-medium">
          {timerMode === 'total_time_only'
            ? 'Target seconds per question (for window estimate)'
            : 'Time per question (seconds)'}
          <input
            className="h-11 min-w-0 rounded-lg border bg-background px-3 text-base md:text-sm"
            min={5}
            max={60}
            type="number"
            value={time}
            onBlur={() => onTimeChange(clampNumberInput(time, 5, 60))}
            onChange={(event) => onTimeChange(event.target.value)}
          />
        </label>
      </div>
    </section>
  );
}
