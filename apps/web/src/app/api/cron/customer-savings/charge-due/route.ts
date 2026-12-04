import { NextResponse } from 'next/server';
import { getCronSecret } from '@/env';
import { hasValidCronSecret } from '@/lib/cron-secret-auth';
import { chargeDueCustomerSavingsGoals } from '@/lib/customer-savings-auto-debit';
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

  try {
    const supabase = createServiceClient();
    const body = formatChargeDueResponse(
      await chargeDueCustomerSavingsGoals({ supabase })
    );

    // Ordinary declines remain counted in `failed`. Operational failures alert
    // whether they occur while processing goals or maintaining Santa attempts.
    return NextResponse.json(body, {
      status: body.success ? 200 : 500,
    });
  } catch (error) {
    const message =
      error instanceof Error
        ? error.message
        : 'Failed to charge due customer savings goals';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
