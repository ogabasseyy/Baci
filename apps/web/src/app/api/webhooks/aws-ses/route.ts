import { type NextRequest, NextResponse } from 'next/server';
import { getAwsSesConfig } from '@/env';
import {
  isValidSnsSubscribeUrl,
  parseSesNotificationPayload,
  snsEnvelopeSchema,
  verifySnsMessageSignature,
} from '@/lib/aws-ses/sns-verifier';
import { recordEmailSuppression } from '@/lib/email-suppression';
import { createServiceClient } from '@/lib/supabase/service';

interface DeliveryLookupRow {
  id: string;
  campaign_id: string;
  merchant_id: string;
}

interface CampaignCounterRow {
  id: string;
  merchant_id: string;
  tenant_id: string | null;
  sent_count: number;
  delivered_count: number;
  bounce_count: number;
  complaint_count: number;
}

export async function POST(request: NextRequest) {
  const sesConfig = getAwsSesConfig();
  if (!sesConfig.snsTopicArn) {
    return NextResponse.json(
      { error: 'AWS SES SNS topic is not configured' },
      { status: 503 }
    );
  }

  const rawBody = await request.text();
  let jsonPayload: unknown;
  try {
    jsonPayload = JSON.parse(rawBody);
  } catch {
    return NextResponse.json(
      { error: 'Invalid JSON payload' },
      { status: 400 }
    );
  }

  const parsedEnvelope = snsEnvelopeSchema.safeParse(jsonPayload);
  if (!parsedEnvelope.success) {
    return NextResponse.json(
      { error: 'Invalid SNS message envelope' },
      { status: 400 }
    );
  }

  const envelope = parsedEnvelope.data;
  if (envelope.TopicArn !== sesConfig.snsTopicArn) {
    return NextResponse.json(
      { error: 'Unexpected SNS TopicArn' },
      { status: 403 }
    );
  }

  const validSignature = await verifySnsMessageSignature(envelope);
  if (!validSignature) {
    return NextResponse.json(
      { error: 'Invalid SNS message signature' },
      { status: 403 }
    );
  }

  if (envelope.Type === 'SubscriptionConfirmation') {
    if (
      envelope.SubscribeURL &&
      isValidSnsSubscribeUrl(envelope.SubscribeURL)
    ) {
      await fetch(envelope.SubscribeURL, { method: 'GET' });
    }
    return NextResponse.json({ confirmed: true });
  }

  if (envelope.Type !== 'Notification') {
    return NextResponse.json({ ignored: true });
  }

  const sesEvent = parseSesNotificationPayload(envelope.Message);
  if (!sesEvent) {
    return NextResponse.json({ ignored: true });
  }

  const supabase = createServiceClient();
  const { data: delivery } = await supabase
    .from('email_campaign_deliveries')
    .select('id, campaign_id, merchant_id')
    .eq('ses_message_id', sesEvent.messageId)
    .maybeSingle<DeliveryLookupRow>();

  const resolvedMerchantId =
    delivery?.merchant_id ?? sesEvent.merchantIdTag ?? null;
  const now = new Date().toISOString();

  if (sesEvent.eventType === 'Bounce') {
    if (sesEvent.isPermanent) {
      if (resolvedMerchantId) {
        for (const recipient of sesEvent.recipients) {
          await recordEmailSuppression({
            email: recipient,
            merchantId: resolvedMerchantId,
            reason: 'hard_bounce',
            source: 'aws_ses_sns',
          });
        }
      } else {
        console.warn(
          '[AWS SES Webhook] Skipping suppression for unmatched hard bounce without merchant context',
          { messageId: sesEvent.messageId }
        );
      }
    }

    if (delivery) {
      const { data: transitioned } = await supabase
        .from('email_campaign_deliveries')
        .update({ status: 'bounced', updated_at: now })
        .eq('id', delivery.id)
        .neq('status', 'bounced')
        .select('id')
        .maybeSingle<{ id: string }>();

      if (transitioned) {
        const { data: campaign } = await supabase
          .rpc('increment_email_campaign_counter', {
            p_campaign_id: delivery.campaign_id,
            p_counter: 'bounce_count',
          })
          .single<CampaignCounterRow>();

        if (
          campaign &&
          sesEvent.isPermanent &&
          campaign.tenant_id &&
          campaign.sent_count >= 50 &&
          campaign.bounce_count / campaign.sent_count > 0.05
        ) {
          await supabase
            .from('email_tenants')
            .update({
              reputation_status: 'paused',
              reputation_pause_reason:
                'Auto-paused: hard bounce rate exceeded 5%',
              updated_at: now,
            })
            .eq('id', campaign.tenant_id);
        }
      }
    }
  } else if (sesEvent.eventType === 'Complaint') {
    if (resolvedMerchantId) {
      for (const recipient of sesEvent.recipients) {
        await recordEmailSuppression({
          email: recipient,
          merchantId: resolvedMerchantId,
          reason: 'spam_complaint',
          source: 'aws_ses_sns',
        });
      }
    } else {
      console.warn(
        '[AWS SES Webhook] Skipping suppression for unmatched complaint without merchant context',
        { messageId: sesEvent.messageId }
      );
    }

    if (delivery) {
      const { data: transitioned } = await supabase
        .from('email_campaign_deliveries')
        .update({ status: 'complained', updated_at: now })
        .eq('id', delivery.id)
        .neq('status', 'complained')
        .select('id')
        .maybeSingle<{ id: string }>();

      if (transitioned) {
        const { data: campaign } = await supabase
          .rpc('increment_email_campaign_counter', {
            p_campaign_id: delivery.campaign_id,
            p_counter: 'complaint_count',
          })
          .single<CampaignCounterRow>();

        if (
          campaign?.tenant_id &&
          campaign.sent_count >= 100 &&
          campaign.complaint_count / campaign.sent_count > 0.001
        ) {
          await supabase
            .from('email_tenants')
            .update({
              reputation_status: 'paused',
              reputation_pause_reason:
                'Auto-paused: spam complaint rate exceeded 0.1%',
              updated_at: now,
            })
            .eq('id', campaign.tenant_id);
        }
      }
    }
  } else if (sesEvent.eventType === 'Delivery' && delivery) {
    const { data: transitioned } = await supabase
      .from('email_campaign_deliveries')
      .update({ status: 'delivered', updated_at: now })
      .eq('id', delivery.id)
      .eq('status', 'sent')
      .select('id')
      .maybeSingle<{ id: string }>();

    if (transitioned) {
      await supabase
        .rpc('increment_email_campaign_counter', {
          p_campaign_id: delivery.campaign_id,
          p_counter: 'delivered_count',
        })
        .single<CampaignCounterRow>();
    }
  }

  return NextResponse.json({ processed: true, eventType: sesEvent.eventType });
}
