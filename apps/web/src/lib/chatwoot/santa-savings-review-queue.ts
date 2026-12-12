import 'server-only';

import { z } from 'zod';
import { hasValidCronSecret } from '@/lib/cron-secret-auth';
import { createServiceClient } from '@/lib/supabase/service';

const configuredMerchantIdsSchema = z.array(z.guid());
type SantaCaseScope = { goalId: string; merchantId: string };

function bindQueueDatabase() {
  // The factory uses the shared service-role credential. Keep the full client
  // inside this closure and expose only the case table and binding probe.
  const client = createServiceClient();
  return {
    entries: () => client.from('santa_savings_entries'),
    findUnbound: (merchantIds: string[]) =>
      client.rpc('find_unbound_santa_savings_case', {
        p_configured_merchant_ids: merchantIds,
      }),
  };
}

/** Limits the authenticated worker to case queue reads and delivery markers. */
export function createSantaSavingsReviewQueue(headers: Headers) {
  // Read only CRON_SECRET to keep unrelated credential authority out of this queue.
  if (!hasValidCronSecret(headers, process.env.CRON_SECRET)) return null;
  let database: ReturnType<typeof bindQueueDatabase> | undefined;
  const open = () => (database ??= bindQueueDatabase());
  const entries = () => open().entries();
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
    async findUnboundPending(
      configuredMerchantIds: string[]
    ): Promise<{ merchant_id: string } | null> {
      const parsed = configuredMerchantIdsSchema.safeParse(
        configuredMerchantIds
      );
      if (!parsed.success)
        throw new Error('Invalid Santa staff inbox merchant IDs');
      const merchantIds = parsed.data.map((id) => id.toLowerCase());
      const { data, error } = await open().findUnbound(merchantIds);
      if (error) throw error;
      return data === null ? null : { merchant_id: data };
    },
    async rotate({ goalId, merchantId }: SantaCaseScope) {
      const { data, error } = await entries()
        .update({ chatwoot_checked_at: new Date().toISOString() })
        .eq('goal_id', goalId)
        .eq('merchant_id', merchantId)
        .is('chatwoot_conversation_id', null)
        .is('chatwoot_quarantined_at', null)
        .select('goal_id')
        .maybeSingle();
      if (error) throw error;
      return data !== null;
    },
    async quarantine({ goalId, merchantId }: SantaCaseScope) {
      const { error, data } = await entries()
        .update({ chatwoot_quarantined_at: new Date().toISOString() })
        .eq('goal_id', goalId)
        .eq('merchant_id', merchantId)
        .is('chatwoot_conversation_id', null)
        .is('chatwoot_quarantined_at', null)
        .select('goal_id')
        .maybeSingle();
      if (error) throw error;
      return data !== null;
    },
    async reserve(
      { goalId, merchantId }: SantaCaseScope,
      priorAttempt: string | null
    ) {
      const claim = entries()
        .update({ chatwoot_attempted_at: new Date().toISOString() })
        .eq('goal_id', goalId)
        .eq('merchant_id', merchantId)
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
    async markDelivered(
      { goalId, merchantId }: SantaCaseScope,
      conversationId: number
    ) {
      const { data, error } = await entries()
        .update({ chatwoot_conversation_id: conversationId })
        .eq('goal_id', goalId)
        .eq('merchant_id', merchantId)
        .is('chatwoot_conversation_id', null)
        .is('chatwoot_quarantined_at', null)
        .select('goal_id')
        .maybeSingle();
      if (error) throw error;
      return data !== null;
    },
  };
}
