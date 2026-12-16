import { randomUUID } from 'node:crypto';
import type { SupabaseClient } from '@supabase/supabase-js';
import {
  type ActivationReminderCadence,
  generateAssuranceActivationReminderEmail,
  generateAssuranceActivationReminderText,
} from '@/lib/email-templates/assurance-activation-reminder';
import {
  generateAssuranceExpiringSoonEmail,
  generateAssuranceExpiringSoonText,
} from '@/lib/email-templates/assurance-expiring-soon';
import {
  generateAssurancePolicyIssuedEmail,
  generateAssurancePolicyIssuedText,
} from '@/lib/email-templates/assurance-policy-issued';
import {
  deliverLifecycleNotification,
  type LifecycleDispatchResult,
  type MerchantAssuranceContext,
} from './assurance-lifecycle-delivery';
import type { AssuranceLifecycleEventType } from './assurance-lifecycle-events';

export {
  type LifecycleDispatchResult,
  type MerchantAssuranceContext,
  resolveMerchantAssuranceContext,
} from './assurance-lifecycle-delivery';
export {
  sendClaimMilestoneNotification,
  sendInspectionStatusNotification,
} from './assurance-lifecycle-policy-alerts';

const ACTIVATION_EVENT_MAP: Record<
  ActivationReminderCadence,
  AssuranceLifecycleEventType
> = {
  delivered: 'activation_reminder_d0',
  day_2: 'activation_reminder_d2',
  day_7: 'activation_reminder_d7',
  manual: 'activation_reminder_manual',
};

/** Dispatches an activation reminder for a delivered, unactivated item. */
export function sendActivationReminder(params: {
  supabase: SupabaseClient;
  context: MerchantAssuranceContext;
  cadence: ActivationReminderCadence;
  orderId: string;
  orderItemId: string;
  orderNumber: string;
  customerId?: string | null;
  customerEmail?: string | null;
  customerName?: string | null;
  deviceLabel: string;
}): Promise<LifecycleDispatchResult> {
  const eventType = ACTIVATION_EVENT_MAP[params.cadence];
  const dedupeKey =
    params.cadence === 'manual'
      ? `act:manual:${params.orderItemId}:${randomUUID().slice(0, 8)}`
      : `act:${params.cadence}:${params.orderItemId}`;
  const recipientName = params.customerName?.trim() || 'Valued Customer';
  const emailData = {
    cadence: params.cadence,
    customerName: recipientName,
    orderNumber: params.orderNumber,
    deviceLabel: params.deviceLabel,
    merchantName: params.context.merchantName,
    assuranceUrl: params.context.assuranceUrl,
    supportEmail: params.context.supportEmail,
  };

  return deliverLifecycleNotification({
    supabase: params.supabase,
    context: params.context,
    orderId: params.orderId,
    orderItemId: params.orderItemId,
    eventType,
    dedupeKey,
    customerId: params.customerId,
    recipientEmail: params.customerEmail,
    recipientName,
    subject: `Activate Ogabassey Assurance for ${params.deviceLabel}`,
    htmlContent: generateAssuranceActivationReminderEmail(emailData),
    textContent: generateAssuranceActivationReminderText(emailData),
    pushTitle: 'Activate Your Device Protection',
    pushBody: `Tap to activate Ogabassey Assurance for ${params.deviceLabel} (Order ${params.orderNumber}).`,
    pushData: {
      type: 'assurance_activation_reminder',
      orderId: params.orderId,
    },
  });
}

/** Dispatches the Policy Issued & Certificate notification (deduped per policy). */
export function sendPolicyIssuedNotification(params: {
  supabase: SupabaseClient;
  context: MerchantAssuranceContext;
  policyId: string;
  orderId?: string | null;
  customerId?: string | null;
  customerEmail?: string | null;
  customerName?: string | null;
  policyNumber: string;
  deviceLabel: string;
  expiryDate?: string | null;
  certificateUrl?: string | null;
  inspectionPending?: boolean;
  inspectionUrl?: string | null;
  retryCount?: number;
}): Promise<LifecycleDispatchResult> {
  const recipientName = params.customerName?.trim() || 'Valued Customer';
  const emailData = {
    customerName: recipientName,
    policyNumber: params.policyNumber,
    deviceLabel: params.deviceLabel,
    expiryDate: params.expiryDate?.slice(0, 10) || null,
    merchantName: params.context.merchantName,
    assuranceUrl: params.context.assuranceUrl,
    certificateUrl: params.certificateUrl,
    inspectionPending: params.inspectionPending,
    inspectionUrl: params.inspectionUrl,
    supportEmail: params.context.supportEmail,
  };

  return deliverLifecycleNotification({
    supabase: params.supabase,
    context: params.context,
    policyId: params.policyId,
    orderId: params.orderId,
    eventType: 'policy_issued_notified',
    dedupeKey: `issued:${params.policyId}`,
    customerId: params.customerId,
    recipientEmail: params.customerEmail,
    recipientName,
    subject: `Ogabassey Assurance Certificate Ready (${params.policyNumber})`,
    htmlContent: generateAssurancePolicyIssuedEmail(emailData),
    textContent: generateAssurancePolicyIssuedText(emailData),
    pushTitle: params.inspectionPending
      ? 'Policy Issued — Complete Video Check'
      : 'Ogabassey Assurance Active',
    pushBody: params.inspectionPending
      ? `Policy ${params.policyNumber} is active. Record your quick video check for ${params.deviceLabel}.`
      : `Policy ${params.policyNumber} for ${params.deviceLabel} is now active.`,
    pushData: { type: 'assurance_policy_issued', policyId: params.policyId },
    metadata: {
      inspectionPending: Boolean(params.inspectionPending),
      ...(params.retryCount !== undefined
        ? { retryCount: params.retryCount }
        : {}),
    },
  });
}

/** Dispatches a targeted or scheduled expiry reminder (`d30`, `d7`, or `manual`). */
export function sendTargetedExpiryReminder(params: {
  supabase: SupabaseClient;
  context: MerchantAssuranceContext;
  policyId: string;
  orderId?: string | null;
  cadence: 'd30' | 'd7' | 'manual';
  customerId?: string | null;
  customerEmail?: string | null;
  customerName?: string | null;
  policyNumber: string;
  deviceLabel: string;
  expiryDate: string;
  daysRemaining: number;
}): Promise<LifecycleDispatchResult> {
  const recipientName = params.customerName?.trim() || 'Valued Customer';
  const formattedExpiry = params.expiryDate.slice(0, 10);
  const eventType: AssuranceLifecycleEventType =
    params.cadence === 'd30'
      ? 'expiry_reminder_d30'
      : params.cadence === 'd7'
        ? 'expiry_reminder_d7'
        : 'expiry_reminder_manual';
  const dedupeKey =
    params.cadence === 'manual'
      ? `exp:manual:${params.policyId}:${randomUUID().slice(0, 8)}`
      : `exp:${params.cadence}:${params.policyId}:${formattedExpiry}`;
  const emailData = {
    customerName: recipientName,
    policyNumber: params.policyNumber,
    deviceLabel: params.deviceLabel,
    expiryDate: formattedExpiry,
    daysRemaining: params.daysRemaining,
    merchantName: params.context.merchantName,
    assuranceUrl: params.context.assuranceUrl,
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
    subject: `Ogabassey Assurance Expiring Soon (${params.policyNumber})`,
    htmlContent: generateAssuranceExpiringSoonEmail(emailData),
    textContent: generateAssuranceExpiringSoonText(emailData),
    pushTitle: 'Ogabassey Assurance Expiring Soon',
    pushBody: `${params.deviceLabel} (${params.policyNumber}) expires on ${formattedExpiry}.`,
    pushData: { type: 'assurance_expiring', policyId: params.policyId },
  });
}
