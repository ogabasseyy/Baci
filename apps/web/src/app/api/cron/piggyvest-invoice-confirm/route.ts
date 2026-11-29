import { after, type NextRequest, NextResponse } from 'next/server';
import { getCronSecret } from '@/env';
import { hasValidCronSecret } from '@/lib/cron-secret-auth';
import { logger } from '@/lib/logger';
import { confirmReceivedPiggyvestOrderPayments } from '@/lib/piggyvest/order-account-confirm';
import { createServiceClient } from '@/lib/supabase/service';

export const maxDuration = 60;

// Finishes Ogabassey invoice payments whose exact PiggyVest transfer the
// webhook already claimed (request status 'received'). The webhook holds only
// the restricted intake login, so this CRON_SECRET-gated route is the single
// privileged step; its permitted chain is pinned by the owner-approved
// "PiggyVest invoice payment confirmation only" exception in
// docs/agent-guidance/service-role-exceptions.md. Scheduled from vps-workers.
//
// Like the wallet pay recovery runtime, this deliberately ignores
// PIGGYVEST_KILL_SWITCH: the webhook already gated money-in, and a transfer
// that was claimed must still finish so a customer's money is never stranded.
// The response carries counts only, never ids, amounts or account numbers.
const DEADLINE_RESERVE_MS = 10_000;

export async function GET(request: NextRequest) {
  const startedAt = Date.now();
  const cronSecret = getCronSecret();
  if (!cronSecret) {
    logger.error({
      message: 'piggyvest-invoice-confirm: CRON_SECRET is not configured',
    });
    return NextResponse.json(
      { error: 'server_misconfigured' },
      { status: 500 }
    );
  }
  if (!hasValidCronSecret(request.headers, cronSecret)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  try {
    const summary = await confirmReceivedPiggyvestOrderPayments({
      deadlineMs: startedAt + maxDuration * 1000 - DEADLINE_RESERVE_MS,
      scheduleAfter: (task) => after(task),
      supabase: createServiceClient('event-pipeline'),
    });
    // Any failed item fails the run so a stuck confirmation pages.
    return NextResponse.json(summary, {
      status: summary.failed > 0 ? 500 : 200,
    });
  } catch (error) {
    logger.error({ error, message: 'piggyvest-invoice-confirm cron failed' });
    return NextResponse.json({ error: 'Cron job failed' }, { status: 500 });
  }
}
