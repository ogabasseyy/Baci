import 'server-only';

import type { SupabaseClient } from '@supabase/supabase-js';
import { recordEmailSuppression } from '@/lib/email-suppression';

export interface VerifiedSesWebhookEvent {
  eventType: 'Bounce' | 'Complaint' | 'Delivery';
  messageId: string;
  recipients: string[];
  isPermanent?: boolean;
}

interface DeliveryLookupRow {
  id: string;
  campaign_id: string;
  merchant_id: string;
  status: string;
  delivered_at: string | null;
}

interface AtomicDeliveryEventResult {
  transitioned: boolean;
  tenant_id: string | null;
  sent_count: number;
  delivered_count: number;
  bounce_count: number;
  permanent_bounce_count: number;
  complaint_count: number;
  unsubscribe_count: number;
  tenant_paused: boolean;
}

export async function processSesWebhookEvent(
  supabase: SupabaseClient,
  sesEvent: VerifiedSesWebhookEvent
): Promise<{ matchedDelivery: boolean }> {
  const { data: delivery, error: lookupError } = await supabase
    .from('email_campaign_deliveries')
    .select('id, campaign_id, merchant_id, status, delivered_at')
    .eq('ses_message_id', sesEvent.messageId)
    .maybeSingle<DeliveryLookupRow>();

  if (lookupError) {
    throw new Error(`Failed to look up SES delivery: ${lookupError.message}`);
  }

  if (!delivery) {
    const { data: test, error: testError } = await supabase
      .from('email_campaign_test_reservations')
      .select('merchant_id, recipient_email')
      .eq('ses_message_id', sesEvent.messageId)
      .maybeSingle<{ merchant_id: string; recipient_email: string }>();
    if (testError) {
      throw new Error(
        `Failed to look up SES test delivery: ${testError.message}`
      );
    }
    if (test) {
      const reason =
        sesEvent.eventType === 'Complaint'
          ? 'spam_complaint'
          : sesEvent.eventType === 'Bounce' && sesEvent.isPermanent
            ? 'hard_bounce'
            : null;
      if (reason && sesEvent.recipients.includes(test.recipient_email)) {
        const suppression = await recordEmailSuppression({
          email: test.recipient_email,
          merchantId: test.merchant_id,
          reason,
          source: 'aws_ses_sns',
          supabase,
        });
        if (!suppression.recorded) {
          throw new Error('Failed to record SES test-send suppression');
        }
      }
      return { matchedDelivery: true };
    }
  }

  const resolvedMerchantId = delivery?.merchant_id ?? null;

  if (sesEvent.eventType === 'Bounce') {
    if (sesEvent.isPermanent) {
      if (resolvedMerchantId) {
        for (const recipient of sesEvent.recipients) {
          const suppression = await recordEmailSuppression({
            email: recipient,
            merchantId: resolvedMerchantId,
            reason: 'hard_bounce',
            source: 'aws_ses_sns',
            supabase,
          });
          if (!suppression.recorded) {
            throw new Error('Failed to record hard bounce suppression');
          }
        }
      } else {
        console.warn(
          '[AWS SES Webhook] Skipping suppression for unmatched hard bounce without delivery context',
          { messageId: sesEvent.messageId }
        );
      }
    }

    if (delivery) {
      const eventType = sesEvent.isPermanent ? 'permanent_bounce' : 'bounce';
      const { error: rpcError } = await supabase
        .rpc('record_email_campaign_delivery_event', {
          p_event_type: eventType,
          p_delivery_id: delivery.id,
        })
        .single<AtomicDeliveryEventResult>();

      if (rpcError) {
        throw new Error(
          `Failed to record ${eventType} delivery event: ${rpcError.message}`
        );
      }
    }
  } else if (sesEvent.eventType === 'Complaint') {
    if (resolvedMerchantId) {
      for (const recipient of sesEvent.recipients) {
        const suppression = await recordEmailSuppression({
          email: recipient,
          merchantId: resolvedMerchantId,
          reason: 'spam_complaint',
          source: 'aws_ses_sns',
          supabase,
        });
        if (!suppression.recorded) {
          throw new Error('Failed to record complaint suppression');
        }
      }
    } else {
      console.warn(
        '[AWS SES Webhook] Skipping suppression for unmatched complaint without delivery context',
        { messageId: sesEvent.messageId }
      );
    }

    if (delivery) {
      const { error: rpcError } = await supabase
        .rpc('record_email_campaign_delivery_event', {
          p_event_type: 'complaint',
          p_delivery_id: delivery.id,
        })
        .single<AtomicDeliveryEventResult>();

      if (rpcError) {
        throw new Error(
          `Failed to record complaint delivery event: ${rpcError.message}`
        );
      }
    }
  } else if (sesEvent.eventType === 'Delivery' && delivery) {
    const { error: rpcError } = await supabase
      .rpc('record_email_campaign_delivery_event', {
        p_event_type: 'delivery',
        p_delivery_id: delivery.id,
      })
      .single<AtomicDeliveryEventResult>();

    if (rpcError) {
      throw new Error(`Failed to record delivery event: ${rpcError.message}`);
    }
  }

  return { matchedDelivery: Boolean(delivery) };
}
