import { sanitizeUrl } from '@/lib/sanitize-core';
import { renderAssuranceEmailShell } from './assurance-email-shell';
import type { MerchantRegistrationInfo } from './shared';

export type ClaimMilestoneStatus =
  | 'submitted'
  | 'offer_sent'
  | 'approved'
  | 'paid'
  | 'disapproved'
  | 'rejected';

export interface AssuranceClaimUpdateEmailData
  extends MerchantRegistrationInfo {
  status: ClaimMilestoneStatus;
  customerName: string;
  policyNumber: string;
  deviceLabel: string;
  stageLabel: string;
  comment?: string | null;
  merchantName: string;
  assuranceUrl: string;
  claimUrl?: string | null;
  supportEmail?: string;
}

const CLAIM_COPY: Record<
  ClaimMilestoneStatus,
  {
    title: string;
    subtitle: string;
    intro: string;
    gradient: string;
    ctaBg: string;
    cardBg: string;
    cardBorder: string;
    cardLabel: string;
    ctaLabel: string;
    callout?: string;
  }
> = {
  submitted: {
    title: 'Your Assurance Claim Has Been Received',
    subtitle: 'Our insurer partner is reviewing your claim submission',
    intro:
      'We received confirmation that your Ogabassey Assurance claim has been logged. Track live updates anytime in your Assurance Hub.',
    gradient: 'linear-gradient(135deg, #2563eb 0%, #1d4ed8 100%)',
    ctaBg: '#2563eb',
    cardBg: '#eff6ff',
    cardBorder: '#bfdbfe',
    cardLabel: '#1e40af',
    ctaLabel: 'Track Claim Progress',
  },
  offer_sent: {
    title: 'Action Required: Review Your Claim Settlement Offer',
    subtitle: 'An insurer settlement offer is ready for your response',
    intro:
      'Good news — Sovereign Trust has issued a settlement offer for your claim. Open your claim portal below to review and accept the offer so payout/repair can proceed.',
    gradient: 'linear-gradient(135deg, #d97706 0%, #b45309 100%)',
    ctaBg: '#d97706',
    cardBg: '#fffbeb',
    cardBorder: '#fde68a',
    cardLabel: '#92400e',
    ctaLabel: 'Review Claim Offer',
    callout:
      'Your claim waits in offer status until you confirm inside the portal.',
  },
  approved: {
    title: 'Your Assurance Claim Was Approved',
    subtitle: 'Your claim settlement is now moving to payout / fulfillment',
    intro:
      'Great news! Your Ogabassey Assurance claim has been approved. Check your Assurance Hub for settlement details.',
    gradient: 'linear-gradient(135deg, #059669 0%, #047857 100%)',
    ctaBg: '#059669',
    cardBg: '#f0fdf4',
    cardBorder: '#bbf7d0',
    cardLabel: '#166534',
    ctaLabel: 'Open Ogabassey Assurance',
  },
  paid: {
    title: 'Your Assurance Claim Payout Is Complete',
    subtitle: 'Your claim settlement has been disbursed',
    intro:
      'Your Ogabassey Assurance claim payout has been completed and marked settled. Reach out to support if you need any extra paperwork.',
    gradient: 'linear-gradient(135deg, #059669 0%, #047857 100%)',
    ctaBg: '#059669',
    cardBg: '#f0fdf4',
    cardBorder: '#bbf7d0',
    cardLabel: '#166534',
    ctaLabel: 'View Settlement Status',
  },
  disapproved: {
    title: 'Update on Your Assurance Claim',
    subtitle: 'Additional review or documentation may be needed',
    intro:
      'Your Ogabassey Assurance claim received an update indicating it was not approved in its current state. Review any adjuster notes below or contact support.',
    gradient: 'linear-gradient(135deg, #dc2626 0%, #b91c1c 100%)',
    ctaBg: '#dc2626',
    cardBg: '#fef2f2',
    cardBorder: '#fecaca',
    cardLabel: '#991b1b',
    ctaLabel: 'View Claim Details',
  },
  rejected: {
    title: 'Update on Your Assurance Claim',
    subtitle: 'Claim declined or closed by insurer',
    intro:
      'Your Ogabassey Assurance claim was marked declined/rejected. Open your Assurance Hub to view details or reach out to our support team for help.',
    gradient: 'linear-gradient(135deg, #dc2626 0%, #b91c1c 100%)',
    ctaBg: '#dc2626',
    cardBg: '#fef2f2',
    cardBorder: '#fecaca',
    cardLabel: '#991b1b',
    ctaLabel: 'View Claim Details',
  },
};

export function generateAssuranceClaimUpdateEmail(
  data: AssuranceClaimUpdateEmailData
): string {
  const copy = CLAIM_COPY[data.status];
  const safeClaimUrl = data.claimUrl ? sanitizeUrl(data.claimUrl) : undefined;
  const ctaUrl = safeClaimUrl || data.assuranceUrl;

  return renderAssuranceEmailShell({
    title: copy.title,
    subtitle: copy.subtitle,
    accentGradient: copy.gradient,
    ctaBackground: copy.ctaBg,
    cardBackground: copy.cardBg,
    cardBorder: copy.cardBorder,
    cardLabelColor: copy.cardLabel,
    customerName: data.customerName,
    introText: copy.intro,
    details: [
      { label: 'Policy Number', value: data.policyNumber, monospace: true },
      { label: 'Covered Device', value: data.deviceLabel },
      { label: 'Claim Stage', value: data.stageLabel },
      ...(data.comment?.trim()
        ? [{ label: 'Adjuster Note', value: data.comment.trim() }]
        : []),
    ],
    ctaLabel: copy.ctaLabel,
    ctaUrl,
    secondaryCtaLabel: safeClaimUrl
      ? 'Open Ogabassey Assurance Hub'
      : undefined,
    secondaryCtaUrl: safeClaimUrl ? data.assuranceUrl : undefined,
    calloutText: copy.callout,
    closingText: `Manage your protection anytime in ${data.merchantName} Profile → Ogabassey Assurance.`,
    supportEmail: data.supportEmail,
    merchantTin: data.merchantTin,
    merchantRcNumber: data.merchantRcNumber,
  });
}

export function generateAssuranceClaimUpdateText(
  data: AssuranceClaimUpdateEmailData
): string {
  const copy = CLAIM_COPY[data.status];
  const safeHub = sanitizeUrl(data.assuranceUrl) || 'https://usebaci.com';
  return [
    `Hello ${data.customerName},`,
    '',
    copy.intro,
    `Policy: ${data.policyNumber} | Device: ${data.deviceLabel} | Stage: ${data.stageLabel}`,
    data.comment?.trim() ? `Note: ${data.comment.trim()}` : '',
    `View details: ${safeHub}`,
    data.supportEmail ? `Support: ${data.supportEmail}` : '',
  ]
    .filter(Boolean)
    .join('\n');
}
