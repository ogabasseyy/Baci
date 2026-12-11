import 'server-only';

import type { SupabaseClient } from '@supabase/supabase-js';
import { recordEmailSuppression } from '@/lib/email-suppression';

export interface VerifiedUnsubscribePayload {
  email: string;
  merchantId: string;
  campaignId?: string;
}

interface AtomicUnsubscribeEventResult {
  transitioned: boolean;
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
    const { data: result, error: rpcError } = await supabase
      .rpc('record_email_campaign_delivery_event', {
        p_event_type: 'unsubscribe',
        p_campaign_id: verified.campaignId,
        p_recipient_email: verified.email,
      })
      .single<AtomicUnsubscribeEventResult>();

    if (rpcError) {
      throw new Error(
        `Failed to record unsubscribe delivery event: ${rpcError.message}`
      );
    }
    incremented = result?.transitioned === true;
  }

  return { incremented };
}
