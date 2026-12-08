import { cookies } from 'next/headers';
import { createClient } from '@/lib/supabase/server';
import {
  normalizeQuizDashboardEvent,
  type QuizDashboardEvent,
} from '@/schemas/quiz-dashboard-event';

const RECENT_EVENTS_LIMIT = 12;

export const QUIZ_DASHBOARD_EVENT_PROJECTION =
  'id, title, mode, status, backend_mode, starts_at, ends_at, question_count, time_per_question_seconds, time_zone, updated_at';

export async function loadRecentQuizEvents(
  merchantId: string
): Promise<QuizDashboardEvent[]> {
  try {
    const supabase = createClient(await cookies());
    const { data, error } = await supabase
      .from('quiz_events')
      .select(QUIZ_DASHBOARD_EVENT_PROJECTION)
      .eq('merchant_id', merchantId)
      .order('updated_at', { ascending: false })
      .limit(RECENT_EVENTS_LIMIT);

    if (error || !Array.isArray(data)) {
      return [];
    }

    return data
      .map((row) => normalizeQuizDashboardEvent(row))
      .filter((event): event is QuizDashboardEvent => event !== null);
  } catch {
    return [];
  }
}
