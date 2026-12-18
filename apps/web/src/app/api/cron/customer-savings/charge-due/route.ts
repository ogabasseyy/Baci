import { NextResponse } from 'next/server';
import { getCronSecret } from '@/env';
import { hasValidCronSecret } from '@/lib/cron-secret-auth';
import { chargeDueCustomerSavingsGoals } from '@/lib/customer-savings-auto-debit';
import { logger } from '@/lib/logger';
import { createServiceClient } from '@/lib/supabase/service';

function formatChargeDueResponse(
  result: Awaited<ReturnType<typeof chargeDueCustomerSavingsGoals>>
) {
  return {
    errored: result.errored,
    failed: result.failed,
    processed: result.processed,
    skipped: result.skipped,
    ...(result.santaPreparationSweepFailed && {
      santaPreparationSweepFailed: result.santaPreparationSweepFailed,
    }),
    ...(result.santaReconciliationClaimFailed && {
      santaReconciliationClaimFailed: result.santaReconciliationClaimFailed,
    }),
    success:
      result.errored === 0 &&
      !result.santaPreparationSweepFailed &&
      !result.santaReconciliationClaimFailed,
  };
}

// Scheduled execution lives in vps-workers; keep CRON_SECRET gating intact.
export async function POST(request: Request) {
  if (!hasValidCronSecret(request.headers, getCronSecret())) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  let stage: 'create_client' | 'charge_due' = 'create_client';
  try {
    const supabase = createServiceClient();
    stage = 'charge_due';
    const body = formatChargeDueResponse(
      await chargeDueCustomerSavingsGoals({ supabase })
    );

    // Ordinary declines remain counted in `failed`. Operational failures alert
    // whether they occur while processing goals or maintaining Santa attempts.
    return NextResponse.json(body, {
      status: body.success ? 200 : 500,
    });
  } catch (error) {
    const message = 'Failed to charge due customer savings goals';
    const code =
      error &&
      typeof error === 'object' &&
      'code' in error &&
      typeof error.code === 'string' &&
      /^[0-9A-Z]{5}$/.test(error.code)
        ? error.code
        : undefined;
    logger.error({ message, stage, ...(code && { code }) });
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
