import type { SupabaseClient } from '@supabase/supabase-js';
import { logger } from '@/lib/logger';
import type { Database } from '@/types/supabase';

// The database clock refreshes its health row at least every 30 seconds while
// healthy, and on every run while failing, so a minute of silence means it
// stopped.
const QUIZ_DEADLINE_CLOCK_STALE_AFTER_MS = 60_000;

/**
 * True only when the database deadline clock reported recently and its latest
 * run did not fail. Otherwise the caller processes deadlines itself. The
 * deadline stages are idempotent, so a false alarm only repeats work.
 */
export async function isQuizDeadlineClockHealthy(
  client: SupabaseClient<Database>
): Promise<boolean> {
  let code = 'NOT_REPORTING';
  try {
    const { data, error } = await client
      .from('quiz_deadline_clock_health_v2')
      .select('last_run_at, consecutive_failures')
      .eq('singleton', true)
      .maybeSingle();
    if (error) {
      code = error.code || 'UNKNOWN';
    } else if (data) {
      const age = Date.now() - Date.parse(data.last_run_at);
      if (age <= QUIZ_DEADLINE_CLOCK_STALE_AFTER_MS) {
        // A clock that catches a stage failure still stamps a fresh run time.
        if (data.consecutive_failures === 0) return true;
        code = 'FAILING';
      }
    }
  } catch {
    code = 'REQUEST_FAILED';
  }
  logger.warn({
    message: 'Quiz deadline clock is not confirmed; worker takes deadlines',
    code,
  });
  return false;
}
