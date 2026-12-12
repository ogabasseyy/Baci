import { QUIZ_DEFAULT_TIME_ZONE } from '@baci/shared';
import type { QuizDashboardEvent } from '@/schemas/quiz-dashboard-event';

export function formatEventInstant(
  iso: string | null,
  timeZone: string
): string {
  if (!iso) return 'Not set';
  const parsed = Date.parse(iso);
  if (Number.isNaN(parsed)) return iso;
  const date = new Date(parsed);
  const options: Intl.DateTimeFormatOptions = {
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
    month: 'short',
    timeZone,
  };
  try {
    return date.toLocaleString(undefined, options);
  } catch {
    return date.toLocaleString(undefined, {
      ...options,
      timeZone: QUIZ_DEFAULT_TIME_ZONE,
    });
  }
}

export function deriveEffectiveStatus(
  event: QuizDashboardEvent,
  nowMs: number
): string {
  if (event.status !== 'active' && event.status !== 'scheduled') {
    return event.status;
  }
  const endsMs = event.endsAt ? Date.parse(event.endsAt) : Number.NaN;
  if (!Number.isNaN(endsMs) && nowMs >= endsMs) {
    return 'completed';
  }
  if (event.status === 'scheduled') {
    const startsMs = event.startsAt ? Date.parse(event.startsAt) : Number.NaN;
    if (!Number.isNaN(startsMs) && nowMs >= startsMs) {
      return 'active';
    }
  }
  return event.status;
}

export function formatRelativeCountdown(
  targetIso: string | null,
  prefix: string,
  nowMs: number
): string | null {
  if (!targetIso) return null;
  const targetMs = Date.parse(targetIso);
  if (Number.isNaN(targetMs)) return null;
  const diffSeconds = Math.round((targetMs - nowMs) / 1000);
  if (diffSeconds <= 0) return null;
  const hours = Math.floor(diffSeconds / 3600);
  const minutes = Math.floor((diffSeconds % 3600) / 60);
  const seconds = diffSeconds % 60;
  if (hours > 0) return `${prefix} ${hours}h ${minutes}m`;
  if (minutes > 0) return `${prefix} ${minutes}m`;
  return `${prefix} ${seconds}s`;
}

export function statusPillClasses(status: string): string {
  switch (status) {
    case 'active':
      return 'border-emerald-500/30 bg-emerald-500/15 text-emerald-700 dark:text-emerald-300';
    case 'scheduled':
      return 'border-amber-500/30 bg-amber-500/15 text-amber-700 dark:text-amber-300';
    case 'completed':
      return 'border-border bg-muted text-muted-foreground';
    case 'cancelled':
      return 'border-destructive/30 bg-destructive/10 text-destructive';
    default:
      return 'border-border bg-muted/60 text-muted-foreground';
  }
}

export function statusLabel(status: string): string {
  switch (status) {
    case 'active':
      return 'Live now';
    case 'scheduled':
      return 'Scheduled';
    case 'completed':
      return 'Completed';
    case 'cancelled':
      return 'Cancelled';
    case 'draft':
      return 'Draft';
    default:
      return status;
  }
}
