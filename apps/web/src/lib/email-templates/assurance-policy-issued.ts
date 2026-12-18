import { sanitizeUrl } from '@/lib/sanitize-core';
import { renderAssuranceEmailShell } from './assurance-email-shell';
import type { MerchantRegistrationInfo } from './shared';

export interface AssurancePolicyIssuedEmailData
  extends MerchantRegistrationInfo {
  customerName: string;
  policyNumber: string;
  deviceLabel: string;
  expiryDate?: string | null;
  merchantName: string;
  assuranceUrl: string;
  certificateUrl?: string | null;
  inspectionPending?: boolean;
  inspectionUrl?: string | null;
  supportEmail?: string;
}

export function generateAssurancePolicyIssuedEmail(
  data: AssurancePolicyIssuedEmailData
): string {
  const safeInspectionUrl = data.inspectionUrl
    ? sanitizeUrl(data.inspectionUrl)
    : undefined;
  const safeCertificateUrl = data.certificateUrl
    ? sanitizeUrl(data.certificateUrl)
    : undefined;
  const needsInspection = Boolean(data.inspectionPending && safeInspectionUrl);

  const details = [
    { label: 'Policy Number', value: data.policyNumber, monospace: true },
    { label: 'Covered Device', value: data.deviceLabel },
    ...(data.expiryDate
      ? [{ label: 'Active Until', value: data.expiryDate }]
      : []),
    {
      label: 'Video Verification',
      value: needsInspection
        ? 'Required — Complete short video check'
        : 'Issued & Active',
    },
  ];

  return renderAssuranceEmailShell({
    title: 'Your Ogabassey Assurance Certificate Is Ready',
    subtitle: needsInspection
      ? 'One quick step left: complete your device video verification'
      : 'Your device is officially protected by Sovereign Trust Insurance',
    accentGradient: 'linear-gradient(135deg, #059669 0%, #0f766e 100%)',
    ctaBackground: '#059669',
    cardBackground: '#f8fafc',
    cardBorder: '#e2e8f0',
    cardLabelColor: '#64748b',
    customerName: data.customerName,
    introText: `Your Ogabassey Assurance policy (${data.policyNumber}) has been issued through ${data.merchantName}. You can download your certificate or file a claim anytime inside your Assurance Hub.`,
    details,
    ctaLabel: needsInspection
      ? 'Complete Video Verification'
      : 'Open Ogabassey Assurance',
    ctaUrl: needsInspection ? (safeInspectionUrl as string) : data.assuranceUrl,
    secondaryCtaLabel: safeCertificateUrl
      ? 'Download Policy Certificate (PDF)'
      : needsInspection
        ? 'View Policy in Assurance Hub'
        : undefined,
    secondaryCtaUrl:
      safeCertificateUrl || (needsInspection ? data.assuranceUrl : undefined),
    calloutText: needsInspection
      ? 'Important: Complete your 60-second MyCover device video verification so claims can be approved without delay.'
      : undefined,
    closingText:
      'Keep this email for your records. Your policy also appears in Profile → Ogabassey Assurance on the mobile app and website.',
    supportEmail: data.supportEmail,
    merchantTin: data.merchantTin,
    merchantRcNumber: data.merchantRcNumber,
  });
}

export function generateAssurancePolicyIssuedText(
  data: AssurancePolicyIssuedEmailData
): string {
  const safeHub = sanitizeUrl(data.assuranceUrl) || 'https://usebaci.com';
  const safeInspect = data.inspectionUrl
    ? sanitizeUrl(data.inspectionUrl)
    : undefined;
  return [
    `Hello ${data.customerName},`,
    '',
    `Your Ogabassey Assurance policy (${data.policyNumber}) for ${data.deviceLabel} is ready.`,
    data.expiryDate ? `Active until: ${data.expiryDate}` : '',
    data.inspectionPending && safeInspect
      ? `Complete your required video verification here: ${safeInspect}`
      : '',
    `Open Ogabassey Assurance: ${safeHub}`,
    data.supportEmail ? `Support: ${data.supportEmail}` : '',
  ]
    .filter(Boolean)
    .join('\n');
}
