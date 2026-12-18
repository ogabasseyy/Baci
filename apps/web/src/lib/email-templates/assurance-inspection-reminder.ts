import { sanitizeUrl } from '@/lib/sanitize-core';
import { renderAssuranceEmailShell } from './assurance-email-shell';
import type { MerchantRegistrationInfo } from './shared';

export type InspectionReminderMode = 'pending' | 'retake' | 'completed';

export interface AssuranceInspectionReminderEmailData
  extends MerchantRegistrationInfo {
  mode: InspectionReminderMode;
  customerName: string;
  policyNumber: string;
  deviceLabel: string;
  merchantName: string;
  assuranceUrl: string;
  inspectionUrl?: string | null;
  supportEmail?: string;
}

const MODE_COPY: Record<
  InspectionReminderMode,
  {
    title: string;
    subtitle: string;
    intro: string;
    gradient: string;
    ctaBg: string;
    cardBg: string;
    cardBorder: string;
    cardLabel: string;
    statusValue: string;
    ctaLabel: string;
    callout?: string;
  }
> = {
  pending: {
    title: 'Complete Your Assurance Video Verification',
    subtitle: 'Finish your 60-second device check to unlock fast claims',
    intro:
      'Your Ogabassey Assurance policy is issued, and one quick step remains: record a short video inspection of your device using the link below.',
    gradient: 'linear-gradient(135deg, #2563eb 0%, #1d4ed8 100%)',
    ctaBg: '#2563eb',
    cardBg: '#eff6ff',
    cardBorder: '#bfdbfe',
    cardLabel: '#1e40af',
    statusValue: 'Pending Video Verification',
    ctaLabel: 'Start Video Verification',
    callout:
      'Tip: Ensure good lighting and have the insured device ready in front of your camera.',
  },
  retake: {
    title: 'Video Verification Retake Needed',
    subtitle: 'Your recent device video check needs another quick recording',
    intro:
      'Our insurance partner could not approve your recent device inspection video. Please retake the short video check so your protection stays claim-ready.',
    gradient: 'linear-gradient(135deg, #d97706 0%, #b45309 100%)',
    ctaBg: '#d97706',
    cardBg: '#fffbeb',
    cardBorder: '#fde68a',
    cardLabel: '#92400e',
    statusValue: 'Retake Required',
    ctaLabel: 'Retake Video Verification',
    callout:
      'Make sure the full screen and IMEI/serial sticker (when prompted) remain clearly visible without glare.',
  },
  completed: {
    title: 'Device Verified & Claim-Ready',
    subtitle: 'Your Ogabassey Assurance video verification passed',
    intro:
      'Great news! Your device video verification has been approved. Your Ogabassey Assurance policy is now 100% verified and ready if you ever need to file a claim.',
    gradient: 'linear-gradient(135deg, #059669 0%, #047857 100%)',
    ctaBg: '#059669',
    cardBg: '#f0fdf4',
    cardBorder: '#bbf7d0',
    cardLabel: '#166534',
    statusValue: 'Verified & Active',
    ctaLabel: 'View Policy in Assurance Hub',
  },
};

export function generateAssuranceInspectionReminderEmail(
  data: AssuranceInspectionReminderEmailData
): string {
  const copy = MODE_COPY[data.mode];
  const safeInspectUrl = data.inspectionUrl
    ? sanitizeUrl(data.inspectionUrl)
    : undefined;
  const useInspectCta = data.mode !== 'completed' && Boolean(safeInspectUrl);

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
      { label: 'Verification Status', value: copy.statusValue },
    ],
    ctaLabel: copy.ctaLabel,
    ctaUrl: useInspectCta ? (safeInspectUrl as string) : data.assuranceUrl,
    secondaryCtaLabel: useInspectCta
      ? 'Open Ogabassey Assurance Hub'
      : undefined,
    secondaryCtaUrl: useInspectCta ? data.assuranceUrl : undefined,
    calloutText: copy.callout,
    closingText: `Available anytime under Profile → Ogabassey Assurance at ${data.merchantName}.`,
    supportEmail: data.supportEmail,
    merchantTin: data.merchantTin,
    merchantRcNumber: data.merchantRcNumber,
  });
}

export function generateAssuranceInspectionReminderText(
  data: AssuranceInspectionReminderEmailData
): string {
  const copy = MODE_COPY[data.mode];
  const safeHub = sanitizeUrl(data.assuranceUrl) || 'https://usebaci.com';
  const safeInspect = data.inspectionUrl
    ? sanitizeUrl(data.inspectionUrl)
    : undefined;
  return [
    `Hello ${data.customerName},`,
    '',
    copy.intro,
    `Policy: ${data.policyNumber} | Device: ${data.deviceLabel}`,
    data.mode !== 'completed' && safeInspect
      ? `Verification link: ${safeInspect}`
      : '',
    `Assurance Hub: ${safeHub}`,
    data.supportEmail ? `Support: ${data.supportEmail}` : '',
  ]
    .filter(Boolean)
    .join('\n');
}
