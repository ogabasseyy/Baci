import { NextResponse } from 'next/server';
import { hasValidCronSecret } from '@/lib/cron-secret-auth';
import { logger } from '@/lib/logger';
import { createServiceClient } from '@/lib/supabase/service';
import { runAssuranceLifecycleSweep } from '@/services/assurance-lifecycle-cron';

export const maxDuration = 60;

/**
 * Daily automated Assurance lifecycle cron: syncs MyCover claims, expires
 * overdue policies, and dispatches deduplicated activation, inspection, and
 * expiry reminders.
 */
export async function GET(request: Request) {
  if (!hasValidCronSecret(request.headers, process.env.CRON_SECRET)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  try {
    const supabase = createServiceClient();
    const summary = await runAssuranceLifecycleSweep(supabase);
    return NextResponse.json({ success: true, summary });
  } catch (error) {
    logger.error({
      message: 'Assurance lifecycle cron sweep failed',
      error,
    });
    return NextResponse.json(
      { error: 'Assurance lifecycle sweep failed' },
      { status: 500 }
    );
  }
}
