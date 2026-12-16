import { randomUUID } from 'node:crypto';
import type { SupabaseClient } from '@supabase/supabase-js';
import {
  type ClaimMilestoneStatus,
  generateAssuranceClaimUpdateEmail,
  generateAssuranceClaimUpdateText,
} from '@/lib/email-templates/assurance-claim-update';
import {
  generateAssuranceInspectionReminderEmail,
  generateAssuranceInspectionReminderText,
  type InspectionReminderMode,
} from '@/lib/email-templates/assurance-inspection-reminder';
import {
  deliverLifecycleNotification,
  type LifecycleDispatchResult,
  type MerchantAssuranceContext,
} from './assurance-lifecycle-delivery';
import type { AssuranceLifecycleEventType } from './assurance-lifecycle-events';

/** Dispatches a video verification prompt, retake alert, or verified confirmation. */
export function sendInspectionStatusNotification(params: {
  supabase: SupabaseClient;
  context: MerchantAssuranceContext;
  policyId: string;
  orderId?: string | null;
  mode: InspectionReminderMode;
  cadenceKey: 'd2' | 'd5' | 'manual' | 'webhook';
  eventId?: string | null;
  customerId?: string | null;
  customerEmail?: string | null;
  customerName?: string | null;
  policyNumber: string;
  deviceLabel: string;
  inspectionUrl?: string | null;
  retryCount?: number;
}): Promise<LifecycleDispatchResult> {
  const recipientName = params.customerName?.trim() || 'Valued Customer';
  const eventType: AssuranceLifecycleEventType =
    params.mode === 'completed'
      ? 'inspection_completed_notified'
      : params.mode === 'retake'
        ? 'inspection_failed_notified'
        : params.cadenceKey === 'd2'
          ? 'inspection_reminder_d2'
          : params.cadenceKey === 'd5'
            ? 'inspection_reminder_d5'
            : 'inspection_reminder_manual';

  const dedupeKey =
    params.cadenceKey === 'manual'
      ? `insp:manual:${params.policyId}:${randomUUID().slice(0, 8)}`
      : params.cadenceKey === 'webhook'
        ? params.mode === 'retake' && params.eventId
          ? `insp:retake:webhook:${params.policyId}:${params.eventId}`
          : `insp:${params.mode}:webhook:${params.policyId}`
        : `insp:${params.mode}:${params.cadenceKey}:${params.policyId}`;

  const emailData = {
    mode: params.mode,
    customerName: recipientName,
    policyNumber: params.policyNumber,
    deviceLabel: params.deviceLabel,
    merchantName: params.context.merchantName,
    assuranceUrl: params.context.assuranceUrl,
    inspectionUrl: params.inspectionUrl,
    supportEmail: params.context.supportEmail,
  };

  return deliverLifecycleNotification({
    supabase: params.supabase,
    context: params.context,
    policyId: params.policyId,
    orderId: params.orderId,
    eventType,
    dedupeKey,
    customerId: params.customerId,
    recipientEmail: params.customerEmail,
    recipientName,
    subject:
      params.mode === 'completed'
        ? `Video Verification Approved (${params.policyNumber})`
        : params.mode === 'retake'
          ? `Retake Needed: Video Verification (${params.policyNumber})`
          : `Complete Video Verification (${params.policyNumber})`,
    htmlContent: generateAssuranceInspectionReminderEmail(emailData),
    textContent: generateAssuranceInspectionReminderText(emailData),
    pushTitle:
      params.mode === 'completed'
        ? 'Device Video Verification Approved'
        : params.mode === 'retake'
          ? 'Video Verification Retake Needed'
          : 'Complete Video Verification',
    pushBody:
      params.mode === 'completed'
        ? `${params.deviceLabel} (${params.policyNumber}) is verified and claim-ready.`
        : `Tap to complete video verification for ${params.deviceLabel} (${params.policyNumber}).`,
    pushData: { type: 'assurance_inspection', policyId: params.policyId },
    metadata: {
      mode: params.mode,
      cadenceKey: params.cadenceKey,
      ...(params.eventId ? { eventId: params.eventId } : {}),
      ...(params.retryCount !== undefined
        ? { retryCount: params.retryCount }
        : {}),
    },
  });
}

/** Dispatches a claim lifecycle milestone alert (`offer_sent`, `approved`, `paid`, etc.). */
export function sendClaimMilestoneNotification(params: {
  supabase: SupabaseClient;
  context: MerchantAssuranceContext;
  policyId: string;
  orderId?: string | null;
  status: ClaimMilestoneStatus;
  stageLabel: string;
  comment?: string | null;
  claimId?: string | null;
  customerId?: string | null;
  customerEmail?: string | null;
  customerName?: string | null;
  policyNumber: string;
  deviceLabel: string;
  claimUrl?: string | null;
  retryCount?: number;
}): Promise<LifecycleDispatchResult> {
  const recipientName = params.customerName?.trim() || 'Valued Customer';
  const emailData = {
    status: params.status,
    customerName: recipientName,
    policyNumber: params.policyNumber,
    deviceLabel: params.deviceLabel,
    stageLabel: params.stageLabel,
    comment: params.comment,
    merchantName: params.context.merchantName,
    assuranceUrl: params.context.assuranceUrl,
    claimUrl: params.claimUrl,
    supportEmail: params.context.supportEmail,
  };

  return deliverLifecycleNotification({
    supabase: params.supabase,
    context: params.context,
    policyId: params.policyId,
    orderId: params.orderId,
    eventType: 'claim_status_notified',
    dedupeKey: `claim:${params.policyId}:${params.status}:${params.claimId || 'na'}`,
    customerId: params.customerId,
    recipientEmail: params.customerEmail,
    recipientName,
    subject:
      params.status === 'offer_sent'
        ? `Claim Settlement Offer Ready (${params.policyNumber})`
        : `Assurance Claim Update: ${params.stageLabel} (${params.policyNumber})`,
    htmlContent: generateAssuranceClaimUpdateEmail(emailData),
    textContent: generateAssuranceClaimUpdateText(emailData),
    pushTitle:
      params.status === 'offer_sent'
        ? 'Review Your Claim Settlement Offer'
        : `Claim Update: ${params.stageLabel}`,
    pushBody: `${params.deviceLabel} (${params.policyNumber}) — ${params.stageLabel}.`,
    pushData: { type: 'assurance_claim', policyId: params.policyId },
    metadata: {
      status: params.status,
      stageLabel: params.stageLabel,
      ...(params.comment ? { comment: params.comment } : {}),
      ...(params.claimId ? { claimId: params.claimId } : {}),
      ...(params.retryCount !== undefined
        ? { retryCount: params.retryCount }
        : {}),
    },
  });
}
