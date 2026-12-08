import { cookies } from 'next/headers';
import { logger } from '@/lib/logger';
import { createClient } from '@/lib/supabase/server';
import {
  normalizeQuizDashboardEvent,
  type QuizDashboardEvent,
} from '@/schemas/quiz-dashboard-event';

const ACTIVE_EVENTS_LIMIT = 20;
const HISTORY_EVENTS_LIMIT = 12;

export const QUIZ_DASHBOARD_EVENT_PROJECTION =
  'id, title, mode, status, backend_mode, starts_at, ends_at, question_count, time_per_question_seconds, time_zone, updated_at';

export interface LoadRecentQuizEventsResult {
  error: string | null;
  events: QuizDashboardEvent[];
}

function parseRows(data: unknown): QuizDashboardEvent[] {
  if (!Array.isArray(data)) return [];
  return data
    .map((row) => normalizeQuizDashboardEvent(row))
    .filter((event): event is QuizDashboardEvent => event !== null);
}

export async function loadRecentQuizEvents(
  merchantId: string
): Promise<LoadRecentQuizEventsResult> {
  try {
    const supabase = createClient(await cookies());
    const [activeResult, historyResult] = await Promise.all([
      supabase
        .from('quiz_events')
        .select(QUIZ_DASHBOARD_EVENT_PROJECTION)
        .eq('merchant_id', merchantId)
        .in('status', ['active', 'scheduled'])
        .order('starts_at', { ascending: true })
        .limit(ACTIVE_EVENTS_LIMIT),
      supabase
        .from('quiz_events')
        .select(QUIZ_DASHBOARD_EVENT_PROJECTION)
        .eq('merchant_id', merchantId)
        .in('status', ['completed', 'cancelled', 'draft'])
        .order('updated_at', { ascending: false })
        .limit(HISTORY_EVENTS_LIMIT),
    ]);

    const seen = new Set<string>();
    const combined: QuizDashboardEvent[] = [];
    for (const event of [
      ...(activeResult.error ? [] : parseRows(activeResult.data)),
      ...(historyResult.error ? [] : parseRows(historyResult.data)),
    ]) {
      if (!seen.has(event.id)) {
        seen.add(event.id);
        combined.push(event);
      }
    }

    if (activeResult.error || historyResult.error) {
      logger.error({
        activeError: activeResult.error?.message,
        event: 'load_recent_quiz_events_failed',
        historyError: historyResult.error?.message,
        merchantId,
        message: 'Failed to load recent quiz events',
      });
      return {
        error:
          combined.length > 0
            ? 'Some quiz events could not be loaded'
            : 'Failed to load recent quiz events',
        events: combined,
      };
    }

    return { error: null, events: combined };
  } catch (cause: unknown) {
    logger.error({
      error: cause instanceof Error ? cause.message : String(cause),
      event: 'load_recent_quiz_events_threw',
      merchantId,
      message: 'Failed to load recent quiz events',
    });
    return {
      error: 'Failed to load recent quiz events',
      events: [],
    };
  }
}
