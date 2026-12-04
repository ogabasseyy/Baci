import type { SupabaseClient } from '@supabase/supabase-js';
import { NextResponse } from 'next/server';
import { getMerchantInboxBindings } from '@/lib/chatwoot/merchant-inbox-config';
import { deliverSantaSavingsCase } from '@/lib/chatwoot/santa-savings-review';
import { hasValidCronSecret } from '@/lib/cron-secret-auth';
import { logger } from '@/lib/logger';
import { createServiceClient } from '@/lib/supabase/service';
import { santaReviewEntrySchema } from '@/schemas/santa-savings-review';

export const maxDuration = 60;
const DELIVERY_CONCURRENCY = 4;
const DELIVERY_BATCH_SIZE = 2 * DELIVERY_CONCURRENCY;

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
    const bindings = new Map(
      getMerchantInboxBindings().map((binding) => [binding.merchantId, binding])
    );
    if (!bindings.size) {
      logger.warn({
        message: 'Santa Savings staff delivery has no configured inbox',
      });
      return NextResponse.json({
        delivered: 0,
        pending: 0,
        failed: 0,
        status: 'not_configured',
      });
    }
    const client: SupabaseClient = createServiceClient('event-pipeline');
    const { data, error } = await client
      .from('santa_savings_entries')
      .select(
        'goal_id, merchant_id, customer_id, device_name, device_price, letter, good_deed, verified_amount, decision, chatwoot_attempted_at'
      )
      .not('decision', 'is', null)
      .is('chatwoot_conversation_id', null)
      .in('merchant_id', Array.from(bindings.keys()))
      .order('chatwoot_checked_at', { ascending: true, nullsFirst: true })
      .limit(DELIVERY_BATCH_SIZE);
    if (error) throw error;

    let delivered = 0;
    let pending = 0;
    let failed = 0;
    const rows = data ?? [];
    const deliver = async (row: (typeof rows)[number]) => {
      let stage = 'advance_queue';
      try {
        const binding = bindings.get(row.merchant_id);
        if (!binding) return;
        const parsed = santaReviewEntrySchema.safeParse(row);
        // Rotate malformed rows too, so they cannot block valid cases.
        const touch = await client
          .from('santa_savings_entries')
          .update({ chatwoot_checked_at: new Date().toISOString() })
          .eq('goal_id', row.goal_id);
        if (touch.error) throw touch.error;
        stage = 'validate_entry';
        if (!parsed.success) throw parsed.error;
        const entry = parsed.data;
        stage = 'deliver_case';
        const conversationId = await deliverSantaSavingsCase(
          binding,
          entry,
          async () => {
            const claim = client
              .from('santa_savings_entries')
              .update({ chatwoot_attempted_at: new Date().toISOString() })
              .eq('goal_id', entry.goal_id)
              .is('chatwoot_conversation_id', null);
            const reserved = await (entry.chatwoot_attempted_at
              ? claim.eq('chatwoot_attempted_at', entry.chatwoot_attempted_at)
              : claim.is('chatwoot_attempted_at', null)
            )
              .select('goal_id')
              .maybeSingle();
            if (reserved.error) throw reserved.error;
            return reserved.data !== null;
          }
        );
        if (conversationId === null) {
          pending++;
          return;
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
    };
    for (let offset = 0; offset < rows.length; offset += DELIVERY_CONCURRENCY) {
      await Promise.all(
        rows.slice(offset, offset + DELIVERY_CONCURRENCY).map(deliver)
      );
    }
    if (pending)
      logger.warn({ message: 'Santa Savings staff delivery pending', pending });
    if (delivered > 0 && failed > 0) {
      logger.error({
        message: 'Santa Savings staff delivery partially failed',
        delivered,
        pending,
        failed,
      });
      return NextResponse.json(
        { delivered, pending, failed, status: 'partial_failure' },
        { status: 207 }
      );
    }
    return NextResponse.json(
      { delivered, pending, failed },
      { status: failed > 0 ? 500 : 200 }
    );
  } catch (error) {
    reportFailure('list_cases', error);
    return NextResponse.json(
      { error: 'Could not process Santa Savings reviews' },
      { status: 500 }
    );
  }
}
