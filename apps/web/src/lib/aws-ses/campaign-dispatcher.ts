import 'server-only';

import { setTimeout as sleep } from 'node:timers/promises';

import type { SupabaseClient } from '@supabase/supabase-js';
import { type AwsSesConfig, getAwsSesConfig } from '@/lib/aws-ses/config';
import { isEmailSuppressed } from '@/lib/email-suppression';
import type { readCampaignBatch } from './campaign-batch';
import {
  claimCampaignDelivery,
  fetchAllProcessedRecipientEmails,
  getRemainingQuota,
  isTenantPaused,
  markCampaignDeliverySendStarted,
  persistCampaignSummary,
  recordCampaignDeliveryOutcome,
  reevaluateCampaignReputation,
} from './campaign-delivery-store';
import { queueEmailCampaignForWorker } from './campaign-queue-enqueue';
import { dispatchTestCampaignEmail } from './campaign-summary-store';
import {
  type DispatchCampaignResult,
  type EmailCampaignRow,
  ensureMerchantEmailTenant,
  loadCampaignOrThrow,
  renderCampaignForRecipient,
  resolveAuthorizedFromAddress,
} from './campaign-tenant';
import {
  AwsSesError,
  type SesFetchImplementation,
  sendSesEmail,
} from './client';
import { deferredBatch } from './deferred-batch';
import { isSkipped } from './is-skipped';
import { resolveSegmentRecipients } from './segment-recipients';
import { ensureSenderDomainAssociated } from './tenant-resources';

export {
  type DispatchCampaignResult,
  EMAIL_CAMPAIGN_SELECT,
  EMAIL_TENANT_SELECT,
  type EmailCampaignRow,
  type EmailTenantRow,
  ensureMerchantEmailTenant,
} from './campaign-tenant';
export { queueEmailCampaignForWorker };

export async function dispatchEmailCampaign({
  campaignId,
  merchantId,
  supabase,
  testEmail,
  batchLimit,
  readBatch,
  paceDelayMs = 0,
  returnOnQuotaReached = false,
  config = getAwsSesConfig(),
  fetchImpl,
  sleepImpl = sleep,
}: {
  campaignId: string;
  merchantId: string;
  supabase: SupabaseClient;
  testEmail?: string;
  batchLimit?: number;
  readBatch?: typeof readCampaignBatch;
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

  const snapshot = testEmail
    ? undefined
    : await readBatch?.(supabase, campaignId, batchLimit);
  if (snapshot?.deferred) return deferredBatch(campaignId, snapshot.remaining);
  const fromAddress = await resolveAuthorizedFromAddress(
    supabase,
    merchantId,
    tenant,
    config,
    fetchImpl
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
    return dispatchTestCampaignEmail({
      supabase,
      config,
      campaign,
      tenant,
      merchantId,
      fromAddress,
      fromName,
      testEmail,
      fetchImpl,
    });
  }

  if (!config.unsubscribeSecret) {
    throw new Error(
      'AWS_SES_UNSUBSCRIBE_SECRET is required before sending marketing campaigns'
    );
  }

  const eligibleRecipients =
    snapshot?.recipients ??
    (await resolveSegmentRecipients(supabase, merchantId, campaign.segment));
  const alreadyProcessed = snapshot
    ? null
    : await fetchAllProcessedRecipientEmails(supabase, campaignId);
  const pendingRecipients = eligibleRecipients.filter(
    (r) => !alreadyProcessed?.has(r.email)
  );
  const remaining = snapshot?.remaining ?? pendingRecipients.length;
  const quota = snapshot
    ? snapshot.recipients.length
    : await getRemainingQuota(supabase, merchantId, tenant, batchLimit);
  if (quota <= 0 && remaining > 0) {
    if (returnOnQuotaReached) return deferredBatch(campaignId, remaining);
    throw new Error(
      'Daily warm-up or monthly fair-use send limit reached for this tenant'
    );
  }

  const batch = pendingRecipients.slice(0, quota);
  let sentNow = 0;
  let failedNow = 0;
  let processedInLoop = 0;
  let stoppedForPause = false;
  let quotaReachedInLoop = false;

  for (let index = 0; index < batch.length; index += 1) {
    if (index > 0 && (await isTenantPaused(supabase, tenant.id))) {
      stoppedForPause = true;
      break;
    }

    const recipient = batch[index];

    if (
      !snapshot &&
      (await isEmailSuppressed(recipient.email, merchantId, supabase))
    ) {
      processedInLoop += 1;
      continue;
    }

    const claim = await claimCampaignDelivery(supabase, {
      campaignId,
      merchantId,
      recipientEmail: recipient.email,
      recipientName: recipient.name ?? undefined,
    });
    if (!claim.claimed) {
      if (claim.outcome === 'paused') {
        stoppedForPause = true;
        break;
      }
      if (claim.outcome === 'quota_reached') {
        quotaReachedInLoop = true;
        break;
      }
      processedInLoop += 1;
      continue;
    }

    if (!claim.claimToken) continue;
    const sentAt = await markCampaignDeliverySendStarted(supabase, {
      campaignId,
      merchantId,
      recipientEmail: recipient.email,
      claimToken: claim.claimToken,
    });
    if (!sentAt) {
      if (
        snapshot &&
        (await isSkipped(supabase, campaignId, recipient.email))
      ) {
        processedInLoop += 1;
        continue;
      }
      quotaReachedInLoop = true;
      break;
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
        recipientName: recipient.name ?? undefined,
      });
      const result = await sendSesEmail({
        config,
        fromAddress,
        fromName,
        replyTo: tenant.reply_to_email ?? undefined,
        to: recipient.email,
        toName: recipient.name ?? undefined,
        subject: rendered.subject,
        html: rendered.html,
        text: rendered.text,
        tenantName: tenant.aws_tenant_name,
        configurationSetName: config.configurationSet,
        listUnsubscribeUrl,
        tags: { merchant_id: merchantId, campaign_id: campaignId },
        fetchImpl,
      });
      sesMessageId = result.messageId;
    } catch (error) {
      failedNow += 1;
      if (!(error instanceof AwsSesError && error.explicitlyRejected)) {
        // A timeout or service error can still mean SES accepted this message.
        // Keep the send marker so a later worker cannot automatically resend it.
        throw new Error('SES delivery outcome is uncertain', { cause: error });
      }
      await recordCampaignDeliveryOutcome(supabase, {
        campaignId,
        merchantId,
        recipientEmail: recipient.email,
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
      status: 'sent',
      sentAt,
      messageId: sesMessageId,
    });
    sentNow += 1;

    if (paceDelayMs > 0 && index < batch.length - 1) {
      await sleepImpl(paceDelayMs);
    }
  }

  const remainingEligible = Math.max(0, remaining - processedInLoop);
  const nextStatus: EmailCampaignRow['status'] = stoppedForPause
    ? 'paused'
    : remainingEligible === 0 && failedNow === 0
      ? 'sent'
      : 'sending';

  const { sentCount, status } = await persistCampaignSummary(supabase, {
    campaignId,
    tenantId: tenant.id,
    status: nextStatus,
    totalRecipients: snapshot?.total ?? eligibleRecipients.length,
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
    status,
    ...(quotaReachedInLoop ? { quotaReached: true } : {}),
  };
}
