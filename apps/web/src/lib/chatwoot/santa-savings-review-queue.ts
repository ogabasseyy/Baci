import 'server-only';

import { z } from 'zod';
import { hasValidCronSecret } from '@/lib/cron-secret-auth';
import { createServiceClient } from '@/lib/supabase/service';

const configuredMerchantIdsSchema = z.array(z.guid());

function bindQueueTable() {
  // Keep the shared factory private to this table binding. Callers only get
  // access to the queue operations exposed below.
  const client = createServiceClient();
  return () => client.from('santa_savings_entries');
}

/** Limits the authenticated worker to case queue reads and delivery markers. */
export function createSantaSavingsReviewQueue(headers: Headers) {
  if (!hasValidCronSecret(headers, process.env.CRON_SECRET)) return null;
  let openQueueTable: ReturnType<typeof bindQueueTable> | undefined;
  const entries = () => {
    openQueueTable ??= bindQueueTable();
    return openQueueTable();
  };
  return {
    list(merchantIds: string[], limit: number) {
      return entries()
        .select(
          'goal_id, merchant_id, customer_id, device_name, device_price, letter, good_deed, verified_amount, decision, chatwoot_attempted_at'
        )
        .not('decision', 'is', null)
        .is('chatwoot_conversation_id', null)
        .is('chatwoot_quarantined_at', null)
        .in('merchant_id', merchantIds)
        .order('chatwoot_checked_at', { ascending: true, nullsFirst: true })
        .limit(limit);
    },
    async findUnboundPending(configuredMerchantIds: string[]) {
      const parsed = configuredMerchantIdsSchema.safeParse(
        configuredMerchantIds
      );
      if (!parsed.success)
        throw new Error('Invalid Santa staff inbox merchant IDs');
      const merchantIds = parsed.data.map((id) => id.toLowerCase());
      const pending = entries()
        .select('merchant_id')
        .not('decision', 'is', null)
        .is('chatwoot_conversation_id', null)
        .is('chatwoot_quarantined_at', null);
      const unbound = merchantIds.length
        ? pending.not('merchant_id', 'in', `(${merchantIds.join(',')})`)
        : pending;
      const { data, error } = await unbound.limit(1).maybeSingle();
      if (error) throw error;
      return data;
    },
    async rotate(goalId: string) {
      const { data, error } = await entries()
        .update({ chatwoot_checked_at: new Date().toISOString() })
        .eq('goal_id', goalId)
        .is('chatwoot_conversation_id', null)
        .is('chatwoot_quarantined_at', null)
        .select('goal_id')
        .maybeSingle();
      if (error) throw error;
      return data !== null;
    },
    async quarantine(goalId: string) {
      const { error, data } = await entries()
        .update({ chatwoot_quarantined_at: new Date().toISOString() })
        .eq('goal_id', goalId)
        .is('chatwoot_conversation_id', null)
        .is('chatwoot_quarantined_at', null)
        .select('goal_id')
        .maybeSingle();
      if (error) throw error;
      return data !== null;
    },
    async reserve(goalId: string, priorAttempt: string | null) {
      const claim = entries()
        .update({ chatwoot_attempted_at: new Date().toISOString() })
        .eq('goal_id', goalId)
        .is('chatwoot_conversation_id', null)
        .is('chatwoot_quarantined_at', null);
      const { error, data } = await (priorAttempt
        ? claim.eq('chatwoot_attempted_at', priorAttempt)
        : claim.is('chatwoot_attempted_at', null)
      )
        .select('goal_id')
        .maybeSingle();
      if (error) throw error;
      return data !== null;
    },
    async markDelivered(goalId: string, conversationId: number) {
      const { data, error } = await entries()
        .update({ chatwoot_conversation_id: conversationId })
        .eq('goal_id', goalId)
        .is('chatwoot_conversation_id', null)
        .is('chatwoot_quarantined_at', null)
        .select('goal_id')
        .maybeSingle();
      if (error) throw error;
      return data !== null;
    },
  };
}
