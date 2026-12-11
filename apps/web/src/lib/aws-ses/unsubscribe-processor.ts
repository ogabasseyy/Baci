import 'server-only';

import type { SupabaseClient } from '@supabase/supabase-js';
import { recordEmailSuppression } from '@/lib/email-suppression';

export interface VerifiedUnsubscribePayload {
  email: string;
  merchantId: string;
  campaignId?: string;
}

export async function processEmailUnsubscribe(
  supabase: SupabaseClient,
  verified: VerifiedUnsubscribePayload
): Promise<{ incremented: boolean }> {
  const suppression = await recordEmailSuppression({
    email: verified.email,
    merchantId: verified.merchantId,
    reason: 'unsubscribed',
    source: 'one_click_unsubscribe',
    supabase,
  });

  if (!suppression.recorded) {
    throw new Error('Failed to record unsubscribe suppression');
  }

  const now = new Date().toISOString();

  const { error: subscriberError } = await supabase
    .from('newsletter_subscribers')
    .update({
      status: 'unsubscribed',
      unsubscribed_at: now,
      updated_at: now,
    })
    .eq('email', verified.email)
    .eq('merchant_id', verified.merchantId);

  if (subscriberError) {
    throw new Error(
      `Failed to mark newsletter subscriber unsubscribed: ${subscriberError.message}`
    );
  }

  let incremented = false;
  if (verified.campaignId) {
    const { data: transitioned, error: deliveryError } = await supabase
      .from('email_campaign_deliveries')
      .update({ status: 'suppressed', updated_at: now })
      .eq('campaign_id', verified.campaignId)
      .eq('recipient_email', verified.email)
      .in('status', ['sent', 'delivered'])
      .select('id')
      .maybeSingle<{ id: string }>();

    if (deliveryError) {
      throw new Error(
        `Failed to update campaign delivery status: ${deliveryError.message}`
      );
    }
    if (transitioned) {
      const { error: rpcError } = await supabase
        .rpc('increment_email_campaign_counter', {
          p_campaign_id: verified.campaignId,
          p_counter: 'unsubscribe_count',
        })
        .single();
      if (rpcError) {
        throw new Error(
          `Failed to increment unsubscribe_count: ${rpcError.message}`
        );
      }
      incremented = true;
    }
  }

  return { incremented };
}
