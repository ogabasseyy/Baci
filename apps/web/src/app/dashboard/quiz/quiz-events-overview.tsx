'use client';

import { QUIZ_DEFAULT_TIME_ZONE } from '@baci/shared';
import {
  CalendarClock,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Cpu,
  FlaskConical,
  History,
  Radio,
  Sparkles,
  Trophy,
} from 'lucide-react';
import { useEffect, useState } from 'react';
import { cn } from '@/lib/utils';
import type { QuizDashboardEvent } from '@/schemas/quiz-dashboard-event';
import {
  deriveEffectiveStatus,
  formatEventInstant,
  formatRelativeCountdown,
  statusLabel,
  statusPillClasses,
} from './quiz-events-overview-format';

export function QuizEventsOverview({
  error = null,
  events,
}: {
  error?: string | null;
  events: QuizDashboardEvent[];
}) {
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [showHistory, setShowHistory] = useState(false);

  const classified = events.map((event) => ({
    effectiveStatus: deriveEffectiveStatus(event, nowMs),
    event,
  }));
  const liveOrUpcoming = classified.filter(
    ({ effectiveStatus }) =>
      effectiveStatus === 'active' || effectiveStatus === 'scheduled'
  );
  const pastEvents = classified.filter(
    ({ effectiveStatus }) =>
      effectiveStatus !== 'active' && effectiveStatus !== 'scheduled'
  );

  const needsSecondTick = liveOrUpcoming.some(({ effectiveStatus, event }) => {
    const targetIso =
      effectiveStatus === 'active' ? event.endsAt : event.startsAt;
    if (!targetIso) return false;
    const targetMs = Date.parse(targetIso);
    return !Number.isNaN(targetMs) && targetMs - nowMs <= 60_000;
  });

  useEffect(() => {
    if (liveOrUpcoming.length === 0) return;
    setNowMs(Date.now());
    const intervalMs = needsSecondTick ? 1_000 : 30_000;
    const id = window.setInterval(() => setNowMs(Date.now()), intervalMs);
    return () => window.clearInterval(id);
  }, [liveOrUpcoming.length, needsSecondTick]);

  if (!error && events.length === 0) return null;

  return (
    <section aria-label="Quiz events overview" className="grid gap-4">
      {error ? (
        <p
          className="rounded-xl border border-destructive/30 bg-destructive/10 p-4 text-sm text-destructive"
          role="alert"
        >
          {error}
        </p>
      ) : null}

      {liveOrUpcoming.length > 0 ? (
        <div className="grid gap-3">
          <div className="flex items-center justify-between gap-2">
            <h2 className="flex items-center gap-2 text-sm font-semibold uppercase tracking-wide text-muted-foreground">
              <Radio className="size-4 text-emerald-500" aria-hidden="true" />
              Active &amp; Upcoming ({liveOrUpcoming.length})
            </h2>
          </div>
          <ul className="grid gap-3 md:grid-cols-2">
            {liveOrUpcoming.map(({ effectiveStatus, event }) => {
              const tz = event.timeZone || QUIZ_DEFAULT_TIME_ZONE;
              const isActive = effectiveStatus === 'active';
              const countdown = isActive
                ? formatRelativeCountdown(event.endsAt, 'Ends in', nowMs)
                : formatRelativeCountdown(event.startsAt, 'Starts in', nowMs);
              return (
                <li
                  key={event.id}
                  className={cn(
                    'flex flex-col justify-between gap-4 rounded-xl border bg-card p-5 shadow-sm transition-colors',
                    isActive
                      ? 'border-emerald-500/40 bg-emerald-500/[0.03]'
                      : 'border-amber-500/30 bg-amber-500/[0.02]'
                  )}
                >
                  <div className="flex flex-col gap-2.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <span
                        className={cn(
                          'inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-semibold',
                          statusPillClasses(effectiveStatus)
                        )}
                      >
                        {isActive ? (
                          <span
                            className="size-1.5 rounded-full bg-emerald-500 animate-pulse"
                            aria-hidden="true"
                          />
                        ) : (
                          <CalendarClock
                            className="size-3"
                            aria-hidden="true"
                          />
                        )}
                        {statusLabel(effectiveStatus)}
                      </span>
                      <span className="inline-flex items-center gap-1 rounded-full border bg-muted/60 px-2.5 py-0.5 text-xs font-medium text-muted-foreground">
                        {event.mode === 'live' ? (
                          <Trophy className="size-3" aria-hidden="true" />
                        ) : (
                          <FlaskConical className="size-3" aria-hidden="true" />
                        )}
                        {event.mode === 'live' ? 'Live mode' : 'Test mode'}
                      </span>
                      {event.backendMode === 'edge_rooms' ? (
                        <span className="inline-flex items-center gap-1 rounded-full border border-sky-500/30 bg-sky-500/10 px-2.5 py-0.5 text-xs font-medium text-sky-700 dark:text-sky-300">
                          <Cpu className="size-3" aria-hidden="true" />
                          Edge Rooms
                        </span>
                      ) : null}
                      {countdown ? (
                        <span className="ml-auto text-xs font-semibold text-foreground">
                          {countdown}
                        </span>
                      ) : null}
                    </div>
                    <h3 className="text-lg font-semibold leading-snug">
                      {event.title}
                    </h3>
                  </div>

                  <dl className="grid grid-cols-2 gap-3 rounded-lg border bg-background/60 p-3 text-xs sm:grid-cols-3">
                    <div>
                      <dt className="text-muted-foreground">Starts</dt>
                      <dd className="mt-0.5 font-medium text-foreground">
                        {formatEventInstant(event.startsAt, tz)}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-muted-foreground">Closes</dt>
                      <dd className="mt-0.5 font-medium text-foreground">
                        {formatEventInstant(event.endsAt, tz)}
                      </dd>
                    </div>
                    <div className="col-span-2 sm:col-span-1">
                      <dt className="text-muted-foreground">Format</dt>
                      <dd className="mt-0.5 font-medium text-foreground">
                        {event.questionCount ?? '—'} Qs
                        {event.timePerQuestionSeconds
                          ? ` · ${event.timePerQuestionSeconds}s/Q`
                          : ''}
                      </dd>
                    </div>
                  </dl>
                </li>
              );
            })}
          </ul>
        </div>
      ) : null}

      {pastEvents.length > 0 ? (
        <div className="rounded-xl border bg-card/70">
          <button
            aria-expanded={showHistory}
            className="flex w-full items-center justify-between gap-2 px-4 py-3 text-left text-sm font-medium text-muted-foreground hover:text-foreground"
            onClick={() => setShowHistory((open) => !open)}
            type="button"
          >
            <span className="inline-flex items-center gap-2">
              <History className="size-4" aria-hidden="true" />
              Recent quizzes ({pastEvents.length})
            </span>
            {showHistory ? (
              <ChevronUp className="size-4" aria-hidden="true" />
            ) : (
              <ChevronDown className="size-4" aria-hidden="true" />
            )}
          </button>
          {showHistory ? (
            <ul className="divide-y border-t">
              {pastEvents.map(({ effectiveStatus, event }) => {
                const tz = event.timeZone || QUIZ_DEFAULT_TIME_ZONE;
                return (
                  <li
                    key={event.id}
                    className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 text-sm"
                  >
                    <div className="min-w-0 flex-1">
                      <p className="truncate font-medium text-foreground">
                        {event.title}
                      </p>
                      <p className="text-xs text-muted-foreground">
                        {formatEventInstant(
                          event.startsAt ?? event.updatedAt,
                          tz
                        )}
                        {event.questionCount
                          ? ` · ${event.questionCount} questions`
                          : ''}
                      </p>
                    </div>
                    <div className="flex items-center gap-2">
                      <span className="rounded-full border bg-muted/50 px-2 py-0.5 text-xs text-muted-foreground">
                        {event.mode === 'live' ? 'Live' : 'Test'}
                      </span>
                      <span
                        className={cn(
                          'inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-xs font-medium',
                          statusPillClasses(effectiveStatus)
                        )}
                      >
                        {effectiveStatus === 'completed' ? (
                          <CheckCircle2 className="size-3" aria-hidden="true" />
                        ) : (
                          <Sparkles className="size-3" aria-hidden="true" />
                        )}
                        {statusLabel(effectiveStatus)}
                      </span>
                    </div>
                  </li>
                );
              })}
            </ul>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}
