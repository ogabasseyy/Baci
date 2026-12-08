'use client';

import { CalendarClock, Layers, Trophy } from 'lucide-react';
import type { FormEvent } from 'react';
import { useState } from 'react';
import type { QuizPrizeProduct } from '@/schemas/quiz-prize-product';
import {
  clampNumber,
  clampNumberInput,
  isQuizDifficulty,
  type QuizDraftConfiguration,
} from './quiz-admin-actions';
import { resolveQuizAuthoringClosesAt } from './quiz-authoring-close-preview';
import { QuizAuthoringSidebar } from './quiz-authoring-sidebar';
import { QuizAuthoringTimingFields } from './quiz-authoring-timing-fields';
import { isQuizAuthoringWindowAllowed } from './quiz-authoring-window-allowed';
import { suggestedQuizDuration } from './quiz-duration';
import { QuizPrizeProductPicker } from './quiz-prize-product-picker';
import { QuizTopicInput } from './quiz-topic-input';
import { useQuizAuthoringClock } from './use-quiz-authoring-clock';
import { useQuizAuthoringSchedule } from './use-quiz-authoring-schedule';
import { useQuizAuthoringWindowSync } from './use-quiz-authoring-window-sync';

export function QuizAuthoringForm({
  disabled,
  initialError,
  initialNextCursor = null,
  initialProducts,
  isGenerating,
  onGenerate,
}: {
  disabled: boolean;
  initialError?: string | null;
  initialNextCursor?: string | null;
  initialProducts: QuizPrizeProduct[];
  isGenerating: boolean;
  onGenerate: (configuration: QuizDraftConfiguration) => void;
}) {
  const [title, setTitle] = useState('Daily Phone Quiz');
  const [topics, setTopics] = useState([
    'iPhone buying advice',
    'Android buying advice',
  ]);
  const [prizeProduct, setPrizeProduct] = useState<QuizPrizeProduct | null>(
    initialProducts.find(
      (product) => product.available && !product.requiresVariantSelection
    ) ?? null
  );
  const [time, setTime] = useState('10');
  const [perTopic, setPerTopic] = useState('1');
  const [requestedWindowMinutes, setWindowMinutes] = useState<string | null>(
    null
  );
  const [difficulty, setDifficulty] = useState<'easy' | 'standard' | 'hard'>(
    'standard'
  );
  const [mode, setMode] = useState<'test' | 'live'>('test');
  const [timingKind, setTimingKind] = useState<'immediate' | 'scheduled'>(
    'scheduled'
  );
  const { scheduledEnd, scheduledStart, setScheduledEnd, setScheduledStart } =
    useQuizAuthoringSchedule(Date.now());
  const [endTouched, setEndTouched] = useState(false);
  const questionCount = topics.length * clampNumber(Number(perTopic), 1, 20);
  const timePerQuestionSeconds = clampNumber(Number(time), 5, 60);
  const suggestedSeconds = suggestedQuizDuration(
    mode,
    questionCount,
    timePerQuestionSeconds
  );
  const windowMinutes = requestedWindowMinutes ?? String(suggestedSeconds / 60);
  useQuizAuthoringWindowSync({
    endTouched,
    mode,
    questionCount,
    scheduledStart,
    setScheduledEnd,
    timePerQuestionSeconds,
  });
  const closesAt = resolveQuizAuthoringClosesAt({
    scheduledEnd,
    timingKind,
    windowMinutes,
  });
  const retickClock = useQuizAuthoringClock();
  const liveWindowMinutes = Number(windowMinutes);
  const timingValid = isQuizAuthoringWindowAllowed({
    liveWindowMinutes,
    mode,
    questionCount,
    scheduledEnd,
    scheduledStart,
    timePerQuestionSeconds,
    timingKind,
  });
  const canSubmit =
    !disabled &&
    !isGenerating &&
    timingValid &&
    Boolean(title.trim() && topics.length && prizeProduct?.available);

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!prizeProduct || !canSubmit) return;
    if (
      !isQuizAuthoringWindowAllowed({
        liveWindowMinutes,
        mode,
        nowMs: Date.now(),
        questionCount,
        scheduledEnd,
        scheduledStart,
        timePerQuestionSeconds,
        timingKind,
      })
    ) {
      retickClock();
      return;
    }
    onGenerate({
      difficulty,
      endTouched,
      liveWindowMinutes,
      windowTouched: requestedWindowMinutes !== null,
      mode,
      prizeProduct,
      questionCountPerTopic: clampNumber(Number(perTopic), 1, 20),
      scheduledEnd,
      scheduledStart,
      timePerQuestionSeconds: clampNumber(Number(time), 5, 60),
      timingKind,
      title: title.trim(),
      topics,
    });
  };

  return (
    <form
      className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_320px]"
      onSubmit={submit}
    >
      <fieldset
        className="min-w-0 space-y-5 rounded-xl border bg-card p-5 shadow-sm sm:p-6"
        disabled={disabled || isGenerating}
      >
        <section className="space-y-4">
          <div className="flex items-center gap-2 border-b pb-3">
            <Trophy className="size-4 text-primary" aria-hidden="true" />
            <h2 className="text-sm font-semibold">Event &amp; Prize</h2>
          </div>
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            <label className="grid gap-2 text-sm font-medium">
              Quiz title
              <input
                className="h-11 min-w-0 rounded-lg border bg-background px-3 text-base md:text-sm"
                required
                value={title}
                onChange={(event) => setTitle(event.target.value)}
              />
            </label>
            <QuizPrizeProductPicker
              disabled={disabled}
              initialError={initialError}
              initialNextCursor={initialNextCursor}
              initialProducts={initialProducts}
              onSelect={setPrizeProduct}
              selectedProduct={prizeProduct}
            />
            <label className="grid gap-2 text-sm font-medium">
              Mode
              <select
                className="h-11 min-w-0 rounded-lg border bg-background px-3 text-base md:text-sm"
                value={mode}
                onChange={(event) =>
                  setMode(event.target.value === 'live' ? 'live' : 'test')
                }
              >
                <option value="test">
                  Test — private rehearsal, no prize awarded
                </option>
                <option value="live">
                  Live — production prize and compliance gates apply
                </option>
              </select>
            </label>
            <label className="grid gap-2 text-sm font-medium">
              Difficulty
              <select
                className="h-11 min-w-0 rounded-lg border bg-background px-3 text-base md:text-sm"
                value={difficulty}
                onChange={(event) => {
                  if (isQuizDifficulty(event.target.value))
                    setDifficulty(event.target.value);
                }}
              >
                <option value="easy">Easy</option>
                <option value="standard">Standard</option>
                <option value="hard">Hard</option>
              </select>
            </label>
          </div>
        </section>

        <section className="space-y-4 border-t pt-5">
          <div className="flex items-center gap-2 border-b pb-3">
            <Layers className="size-4 text-primary" aria-hidden="true" />
            <h2 className="text-sm font-semibold">Questions &amp; Topics</h2>
          </div>
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            <QuizTopicInput
              disabled={disabled}
              onChange={setTopics}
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
                onBlur={() => setPerTopic(clampNumberInput(perTopic, 1, 20))}
                onChange={(event) => setPerTopic(event.target.value)}
              />
            </label>
            <label className="grid gap-2 text-sm font-medium">
              Time per question (seconds)
              <input
                className="h-11 min-w-0 rounded-lg border bg-background px-3 text-base md:text-sm"
                min={5}
                max={60}
                type="number"
                value={time}
                onBlur={() => setTime(clampNumberInput(time, 5, 60))}
                onChange={(event) => setTime(event.target.value)}
              />
            </label>
          </div>
        </section>

        <section className="space-y-4 border-t pt-5">
          <div className="flex items-center gap-2 border-b pb-3">
            <CalendarClock className="size-4 text-primary" aria-hidden="true" />
            <h2 className="text-sm font-semibold">Schedule &amp; Timing</h2>
          </div>
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            <QuizAuthoringTimingFields
              timingKind={timingKind}
              onTimingKindChange={setTimingKind}
              windowMinutes={windowMinutes}
              onWindowMinutesChange={setWindowMinutes}
              scheduledStart={scheduledStart}
              onScheduledStartChange={setScheduledStart}
              scheduledEnd={scheduledEnd}
              onScheduledEndChange={(value) => {
                setEndTouched(true);
                setScheduledEnd(value);
              }}
            />
          </div>
        </section>
      </fieldset>

      <QuizAuthoringSidebar
        canSubmit={canSubmit}
        closesAt={closesAt}
        isGenerating={isGenerating}
        questionCount={questionCount}
        timePerQuestionSeconds={timePerQuestionSeconds}
        timingValid={timingValid}
      />
    </form>
  );
}
