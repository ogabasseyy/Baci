import { NextResponse } from 'next/server';
import { getMerchantInboxBinding } from '@/lib/chatwoot/merchant-inbox-config';
import { deliverSantaSavingsCase } from '@/lib/chatwoot/santa-savings-review';
import { hasValidCronSecret } from '@/lib/cron-secret-auth';
import { logger } from '@/lib/logger';
import { createServiceClient } from '@/lib/supabase/service';
import { santaReviewEntrySchema } from '@/schemas/santa-savings-review';

export const maxDuration = 60;

function reportFailure(stage: string, error: unknown, goalId?: string) {
  const code =
    error &&
    typeof error === 'object' &&
    'code' in error &&
    typeof error.code === 'string' &&
    /^[0-9A-Z]{5}$/.test(error.code)
      ? error.code
      : undefined;
  logger.error({
    message: 'Santa Savings staff delivery failed',
    stage,
    code,
    goalId,
  });
}

export async function GET(request: Request) {
  if (!hasValidCronSecret(request.headers, process.env.CRON_SECRET)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  try {
    const client = createServiceClient();
    const { data, error } = await client
      .from('santa_savings_entries')
      .select(
        'goal_id, merchant_id, customer_id, device_name, device_price, letter, good_deed, verified_amount, decision, chatwoot_attempted_at'
      )
      .not('decision', 'is', null)
      .is('chatwoot_conversation_id', null)
      .order('chatwoot_checked_at', { ascending: true, nullsFirst: true })
      .limit(2);
    if (error) throw error;

    let delivered = 0;
    let pending = 0;
    let failed = 0;
    for (const row of data ?? []) {
      let stage = 'advance_queue';
      try {
        const touch = await client
          .from('santa_savings_entries')
          .update({ chatwoot_checked_at: new Date().toISOString() })
          .eq('goal_id', row.goal_id);
        if (touch.error) throw touch.error;
        stage = 'validate_entry';
        const entry = santaReviewEntrySchema.parse(row);
        const binding = getMerchantInboxBinding(entry.merchant_id);
        if (!binding) {
          pending++;
          continue;
        }
        stage = 'deliver_case';
        const conversationId = await deliverSantaSavingsCase(
          binding,
          entry,
          async () => {
            const reserved = await client
              .from('santa_savings_entries')
              .update({ chatwoot_attempted_at: new Date().toISOString() })
              .eq('goal_id', entry.goal_id)
              .is('chatwoot_attempted_at', null)
              .is('chatwoot_conversation_id', null)
              .select('goal_id')
              .maybeSingle();
            if (reserved.error) throw reserved.error;
            return reserved.data !== null;
          }
        );
        if (conversationId === null) {
          pending++;
          continue;
        }
        stage = 'save_case_id';
        const saved = await client
          .from('santa_savings_entries')
          .update({ chatwoot_conversation_id: conversationId })
          .eq('goal_id', entry.goal_id);
        if (saved.error) throw saved.error;
        delivered++;
      } catch (error) {
        failed++;
        reportFailure(stage, error, row.goal_id);
      }
    }
    if (pending)
      logger.warn({ message: 'Santa Savings staff delivery pending', pending });
    return NextResponse.json(
      { delivered, pending, failed },
      { status: failed ? 500 : 200 }
    );
  } catch (error) {
    reportFailure('list_cases', error);
    return NextResponse.json(
      { error: 'Could not process Santa Savings reviews' },
      { status: 500 }
    );
  }
}
