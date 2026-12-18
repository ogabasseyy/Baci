import { sanitizeUrl } from '@/lib/sanitize-core';
import { renderAssuranceEmailShell } from './assurance-email-shell';
import type { MerchantRegistrationInfo } from './shared';

export type ActivationReminderCadence =
  | 'delivered'
  | 'day_2'
  | 'day_7'
  | 'manual';

export interface AssuranceActivationReminderEmailData
  extends MerchantRegistrationInfo {
  cadence: ActivationReminderCadence;
  customerName: string;
  orderNumber: string;
  deviceLabel: string;
  merchantName: string;
  assuranceUrl: string;
  supportEmail?: string;
}

const CADENCE_COPY: Record<
  ActivationReminderCadence,
  { title: string; subtitle: string; introPrefix: string }
> = {
  delivered: {
    title: 'Activate Your Ogabassey Assurance',
    subtitle:
      'Your prepaid device protection is ready to activate in 60 seconds',
    introPrefix:
      'Your order has been delivered! You already paid for Ogabassey Assurance on this device — submit your device serial/IMEI and quick photo now so your 12-month coverage begins.',
  },
  day_2: {
    title: 'Reminder: Activate Your Device Protection',
    subtitle: 'Your prepaid Ogabassey Assurance coverage has not started yet',
    introPrefix:
      'Friendly reminder: your prepaid Ogabassey Assurance is waiting for activation. Until you activate it, accidental screen and liquid damage is not yet covered.',
  },
  day_7: {
    title: 'Action Required: Activate Ogabassey Assurance',
    subtitle: 'Don’t leave your new device unprotected',
    introPrefix:
      'Your Ogabassey Assurance protection is still unactivated after delivery. Complete the quick activation inside your Assurance Hub today so your coverage is active.',
  },
  manual: {
    title: 'Complete Your Ogabassey Assurance Setup',
    subtitle: 'Your prepaid protection is ready in your Assurance Hub',
    introPrefix:
      'Your merchant has shared a quick link to activate your prepaid Ogabassey Assurance coverage. Confirm your device details below to issue your policy certificate.',
  },
};

export function generateAssuranceActivationReminderEmail(
  data: AssuranceActivationReminderEmailData
): string {
  const copy = CADENCE_COPY[data.cadence];
  return renderAssuranceEmailShell({
    title: copy.title,
    subtitle: copy.subtitle,
    accentGradient: 'linear-gradient(135deg, #059669 0%, #047857 100%)',
    ctaBackground: '#059669',
    cardBackground: '#f0fdf4',
    cardBorder: '#bbf7d0',
    cardLabelColor: '#166534',
    customerName: data.customerName,
    introText: copy.introPrefix,
    details: [
      { label: 'Order Number', value: data.orderNumber, monospace: true },
      { label: 'Covered Device', value: data.deviceLabel },
      { label: 'Coverage Status', value: 'Paid — Awaiting Activation' },
    ],
    ctaLabel: 'Activate Protection Now',
    ctaUrl: data.assuranceUrl,
    calloutText:
      'Your 12-month coverage period only starts once activation completes — no extra payment required.',
    closingText: `Sign in to your ${data.merchantName} account (web or mobile app → Profile → Ogabassey Assurance) to finish in under a minute.`,
    supportEmail: data.supportEmail,
    merchantTin: data.merchantTin,
    merchantRcNumber: data.merchantRcNumber,
  });
}

export function generateAssuranceActivationReminderText(
  data: AssuranceActivationReminderEmailData
): string {
  const safeUrl = sanitizeUrl(data.assuranceUrl) || 'https://usebaci.com';
  return [
    `Hello ${data.customerName},`,
    '',
    CADENCE_COPY[data.cadence].introPrefix,
    '',
    `Order: ${data.orderNumber}`,
    `Device: ${data.deviceLabel}`,
    `Activate protection: ${safeUrl}`,
    data.supportEmail ? `Support: ${data.supportEmail}` : '',
  ]
    .filter(Boolean)
    .join('\n');
}
