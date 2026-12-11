import 'server-only';

import type { SupabaseClient } from '@supabase/supabase-js';
import { type AwsSesConfig, getAwsSesConfig } from '@/lib/aws-ses/config';
import { isEmailSuppressed } from '@/lib/email-suppression';
import {
  claimCampaignDelivery,
  fetchAllProcessedRecipientEmails,
  getRemainingQuota,
  isTenantPaused,
  persistCampaignSummary,
  recordCampaignDeliveryOutcome,
  reevaluateCampaignReputation,
} from './campaign-delivery-store';
import { queueEmailCampaignForWorker } from './campaign-queue-enqueue';
import {
  type DispatchCampaignResult,
  EMAIL_CAMPAIGN_SELECT,
  EMAIL_TENANT_SELECT,
  type EmailCampaignRow,
  type EmailTenantRow,
  ensureMerchantEmailTenant,
  loadCampaignOrThrow,
  renderCampaignForRecipient,
  resolveAuthorizedFromAddress,
} from './campaign-tenant';
import { type SesFetchImplementation, sendSesEmail } from './client';
import { resolveSegmentRecipients } from './segment-recipients';
import { ensureSenderDomainAssociated } from './tenant-resources';

export {
  type DispatchCampaignResult,
  EMAIL_CAMPAIGN_SELECT,
  EMAIL_TENANT_SELECT,
  type EmailCampaignRow,
  type EmailTenantRow,
  ensureMerchantEmailTenant,
  queueEmailCampaignForWorker,
};

function defaultSleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export async function dispatchEmailCampaign({
  campaignId,
  merchantId,
  supabase,
  testEmail,
  batchLimit,
  paceDelayMs = 0,
  returnOnQuotaReached = false,
  config = getAwsSesConfig(),
  fetchImpl,
  sleepImpl = defaultSleep,
}: {
  campaignId: string;
  merchantId: string;
  supabase: SupabaseClient;
  testEmail?: string;
  batchLimit?: number;
  paceDelayMs?: number;
  returnOnQuotaReached?: boolean;
  config?: AwsSesConfig;
  fetchImpl?: SesFetchImplementation;
  sleepImpl?: (ms: number) => Promise<void>;
}): Promise<DispatchCampaignResult> {
  const campaign = await loadCampaignOrThrow(supabase, campaignId, merchantId);

  const tenant = await ensureMerchantEmailTenant(
    supabase,
    merchantId,
    config,
    fetchImpl
  );
  if (tenant.reputation_status === 'paused') {
    throw new Error(
      tenant.reputation_pause_reason ||
        'Sending is paused due to bounce or complaint threshold'
    );
  }

  const fromAddress = await resolveAuthorizedFromAddress(
    supabase,
    merchantId,
    tenant
  );
  await ensureSenderDomainAssociated({
    config,
    tenantName: tenant.aws_tenant_name,
    tenantSendingDomain: tenant.sending_domain,
    fromAddress,
    fetchImpl,
  });
  const fromName = tenant.from_name || 'Baci Store';

  if (testEmail) {
    const normalizedTest = testEmail.trim().toLowerCase();
    const { rendered, listUnsubscribeUrl } = renderCampaignForRecipient({
      config,
      campaign,
      merchantId,
      storeName: fromName,
      recipientEmail: normalizedTest,
    });
    await sendSesEmail({
      config,
      fromAddress,
      fromName,
      replyTo: tenant.reply_to_email ?? undefined,
      to: normalizedTest,
      subject: `[TEST] ${rendered.subject}`,
      html: rendered.html,
      text: rendered.text,
      tenantName: tenant.aws_tenant_name,
      configurationSetName: tenant.aws_configuration_set ?? undefined,
      listUnsubscribeUrl,
      tags: { merchant_id: merchantId, campaign_id: campaignId, mode: 'test' },
      fetchImpl,
    });

    return {
      mode: 'test',
      campaignId,
      attempted: 1,
      sent: 1,
      failed: 0,
      remainingEligible: 0,
      status: campaign.status,
    };
  }

  if (!config.unsubscribeSecret) {
    throw new Error(
      'AWS_SES_UNSUBSCRIBE_SECRET is required before sending marketing campaigns'
    );
  }

  const eligibleRecipients = await resolveSegmentRecipients(
    supabase,
    merchantId,
    campaign.segment
  );
  const alreadyProcessed = await fetchAllProcessedRecipientEmails(
    supabase,
    campaignId
  );
  const pendingRecipients = eligibleRecipients.filter(
    (r) => !alreadyProcessed.has(r.email)
  );

  const quota = await getRemainingQuota(
    supabase,
    merchantId,
    tenant,
    batchLimit
  );
  if (quota <= 0 && pendingRecipients.length > 0) {
    if (returnOnQuotaReached) {
      return {
        mode: 'batch',
        campaignId,
        attempted: 0,
        sent: 0,
        failed: 0,
        remainingEligible: pendingRecipients.length,
        status: 'sending',
        quotaReached: true,
      };
    }
    throw new Error(
      'Daily warm-up or monthly fair-use send limit reached for this tenant'
    );
  }

  const batch = pendingRecipients.slice(0, quota);
  let sentNow = 0;
  let failedNow = 0;
  let processedInLoop = 0;
  let stoppedForPause = false;

  for (let index = 0; index < batch.length; index += 1) {
    if (index > 0 && (await isTenantPaused(supabase, tenant.id))) {
      stoppedForPause = true;
      break;
    }

    const recipient = batch[index];
    const sentAt = new Date().toISOString();

    if (await isEmailSuppressed(recipient.email, merchantId, supabase)) {
      processedInLoop += 1;
      continue;
    }

    const claimed = await claimCampaignDelivery(supabase, {
      campaignId,
      merchantId,
      recipientEmail: recipient.email,
      recipientName: recipient.name,
      now: sentAt,
    });
    if (!claimed) {
      processedInLoop += 1;
      continue;
    }

    processedInLoop += 1;
    let sesMessageId: string | null = null;
    try {
      const { rendered, listUnsubscribeUrl } = renderCampaignForRecipient({
        config,
        campaign,
        merchantId,
        storeName: fromName,
        recipientEmail: recipient.email,
        recipientName: recipient.name,
      });
      const result = await sendSesEmail({
        config,
        fromAddress,
        fromName,
        replyTo: tenant.reply_to_email ?? undefined,
        to: recipient.email,
        toName: recipient.name,
        subject: rendered.subject,
        html: rendered.html,
        text: rendered.text,
        tenantName: tenant.aws_tenant_name,
        configurationSetName: tenant.aws_configuration_set ?? undefined,
        listUnsubscribeUrl,
        tags: { merchant_id: merchantId, campaign_id: campaignId },
        fetchImpl,
      });
      sesMessageId = result.messageId;
    } catch (error) {
      failedNow += 1;
      await recordCampaignDeliveryOutcome(supabase, {
        campaignId,
        merchantId,
        recipientEmail: recipient.email,
        recipientName: recipient.name,
        status: 'failed',
        sentAt,
        errorMessage: error instanceof Error ? error.message : 'Send failed',
      });
      if (paceDelayMs > 0 && index < batch.length - 1) {
        await sleepImpl(paceDelayMs);
      }
      continue;
    }

    await recordCampaignDeliveryOutcome(supabase, {
      campaignId,
      merchantId,
      recipientEmail: recipient.email,
      recipientName: recipient.name,
      status: 'sent',
      sentAt,
      messageId: sesMessageId,
    });
    sentNow += 1;

    if (paceDelayMs > 0 && index < batch.length - 1) {
      await sleepImpl(paceDelayMs);
    }
  }

  const remainingEligible = Math.max(
    0,
    pendingRecipients.length - processedInLoop
  );
  const nextStatus: EmailCampaignRow['status'] = stoppedForPause
    ? 'paused'
    : remainingEligible === 0 && failedNow === 0
      ? 'sent'
      : 'sending';

  const { sentCount } = await persistCampaignSummary(supabase, {
    campaignId,
    tenantId: tenant.id,
    status: nextStatus,
    totalRecipients: eligibleRecipients.length,
    fallbackSentCount: campaign.sent_count + sentNow,
  });

  if (sentNow > 0 || sentCount > campaign.sent_count) {
    await reevaluateCampaignReputation(supabase, campaignId, tenant.id);
  }

  return {
    mode: 'batch',
    campaignId,
    attempted: processedInLoop,
    sent: sentNow,
    failed: failedNow,
    remainingEligible,
    status: nextStatus,
  };
}
