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

interface CampaignCounterRow {
  id: string;
  merchant_id: string;
  tenant_id: string | null;
  sent_count: number;
  delivered_count: number;
  bounce_count: number;
  permanent_bounce_count: number;
  complaint_count: number;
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

  const resolvedMerchantId = delivery?.merchant_id ?? null;
  const now = new Date().toISOString();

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
      const { data: transitioned, error: updateError } = await supabase
        .from('email_campaign_deliveries')
        .update({ status: 'bounced', updated_at: now })
        .eq('id', delivery.id)
        .neq('status', 'bounced')
        .select('id')
        .maybeSingle<{ id: string }>();

      if (updateError) {
        throw new Error(`Failed to mark bounce: ${updateError.message}`);
      }

      if (transitioned) {
        const counterName = sesEvent.isPermanent
          ? 'permanent_bounce_count'
          : 'bounce_count';
        const { data: campaign, error: rpcError } = await supabase
          .rpc('increment_email_campaign_counter', {
            p_campaign_id: delivery.campaign_id,
            p_counter: counterName,
          })
          .single<CampaignCounterRow>();

        if (rpcError) {
          throw new Error(
            `Failed to increment ${counterName}: ${rpcError.message}`
          );
        }

        const permanentBounces =
          campaign?.permanent_bounce_count ?? campaign?.bounce_count ?? 0;
        if (
          campaign &&
          sesEvent.isPermanent &&
          campaign.tenant_id &&
          campaign.sent_count >= 50 &&
          permanentBounces / campaign.sent_count > 0.05
        ) {
          const { error: pauseError } = await supabase
            .from('email_tenants')
            .update({
              reputation_status: 'paused',
              reputation_pause_reason:
                'Auto-paused: hard bounce rate exceeded 5%',
              updated_at: now,
            })
            .eq('id', campaign.tenant_id);
          if (pauseError) {
            throw new Error(
              `Failed to auto-pause tenant on bounce threshold: ${pauseError.message}`
            );
          }
        }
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
      const { data: transitioned, error: updateError } = await supabase
        .from('email_campaign_deliveries')
        .update({ status: 'complained', updated_at: now })
        .eq('id', delivery.id)
        .neq('status', 'complained')
        .select('id')
        .maybeSingle<{ id: string }>();

      if (updateError) {
        throw new Error(`Failed to mark complaint: ${updateError.message}`);
      }

      if (transitioned) {
        const { data: campaign, error: rpcError } = await supabase
          .rpc('increment_email_campaign_counter', {
            p_campaign_id: delivery.campaign_id,
            p_counter: 'complaint_count',
          })
          .single<CampaignCounterRow>();

        if (rpcError) {
          throw new Error(
            `Failed to increment complaint_count: ${rpcError.message}`
          );
        }

        if (
          campaign?.tenant_id &&
          campaign.sent_count >= 100 &&
          campaign.complaint_count / campaign.sent_count > 0.001
        ) {
          const { error: pauseError } = await supabase
            .from('email_tenants')
            .update({
              reputation_status: 'paused',
              reputation_pause_reason:
                'Auto-paused: spam complaint rate exceeded 0.1%',
              updated_at: now,
            })
            .eq('id', campaign.tenant_id);
          if (pauseError) {
            throw new Error(
              `Failed to auto-pause tenant on complaint threshold: ${pauseError.message}`
            );
          }
        }
      }
    }
  } else if (sesEvent.eventType === 'Delivery' && delivery) {
    const updatePatch: Record<string, unknown> = {
      delivered_at: now,
      updated_at: now,
    };
    if (delivery.status === 'sent') {
      updatePatch.status = 'delivered';
    }
    const { data: transitioned, error: updateError } = await supabase
      .from('email_campaign_deliveries')
      .update(updatePatch)
      .eq('id', delivery.id)
      .is('delivered_at', null)
      .select('id')
      .maybeSingle<{ id: string }>();

    if (updateError) {
      throw new Error(`Failed to mark delivery: ${updateError.message}`);
    }

    if (transitioned) {
      const { error: rpcError } = await supabase
        .rpc('increment_email_campaign_counter', {
          p_campaign_id: delivery.campaign_id,
          p_counter: 'delivered_count',
        })
        .single<CampaignCounterRow>();
      if (rpcError) {
        throw new Error(
          `Failed to increment delivered_count: ${rpcError.message}`
        );
      }
    }
  }

  return { matchedDelivery: Boolean(delivery) };
}
