import { escapeHtmlAttribute, escapeHtmlText } from '@/lib/sanitize';
import { sanitizeUrl } from '@/lib/sanitize-core';
import type { MerchantRegistrationInfo } from './shared';
import { buildEscapedRegistrationLine } from './shared';

export interface AssuranceExpiringSoonEmailData
  extends MerchantRegistrationInfo {
  customerName: string;
  policyNumber: string;
  deviceLabel: string;
  expiryDate: string;
  daysRemaining: number;
  merchantName: string;
  assuranceUrl: string;
  supportEmail?: string;
}

export function generateAssuranceExpiringSoonEmail(
  data: AssuranceExpiringSoonEmailData
): string {
  const safeUrl =
    sanitizeUrl(data.assuranceUrl) || sanitizeUrl('https://usebaci.com');
  const registrationLine = buildEscapedRegistrationLine(data);
  const daysText =
    data.daysRemaining <= 0
      ? 'today'
      : data.daysRemaining === 1
        ? 'in 1 day'
        : `in ${data.daysRemaining} days`;

  return `
<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>Your Ogabassey Assurance Protection Is Expiring Soon</title>
</head>
<body style="margin: 0; padding: 0; background-color: #f8fafc; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Arial, sans-serif;">
  <div style="max-width: 600px; margin: 0 auto; padding: 32px 16px;">
    <div style="background: #ffffff; border-radius: 16px; border: 1px solid #e2e8f0; overflow: hidden;">
      <div style="background: linear-gradient(135deg, #d97706 0%, #b45309 100%); padding: 28px 24px; text-align: center; color: #ffffff;">
        <h1 style="margin: 0; font-size: 22px; font-weight: 700;">Ogabassey Assurance Expiring Soon</h1>
        <p style="margin: 8px 0 0 0; font-size: 14px; opacity: 0.95;">Your device protection ends ${escapeHtmlText(daysText)}</p>
      </div>
      <div style="padding: 28px 24px; color: #1e293b;">
        <p style="margin: 0 0 16px 0; font-size: 15px;">Hello ${escapeHtmlText(data.customerName)},</p>
        <p style="margin: 0 0 20px 0; font-size: 14px; line-height: 1.6; color: #475569;">
          This is a quick reminder that your <strong>Ogabassey Assurance</strong> protection from ${escapeHtmlText(data.merchantName)} for <strong>${escapeHtmlText(data.deviceLabel)}</strong> is scheduled to expire ${escapeHtmlText(daysText)}. If you need to report any covered screen or liquid damage before expiration, please submit your claim right inside the app or online.
        </p>

        <div style="background: #fffbeb; border: 1px solid #fde68a; border-radius: 12px; padding: 16px; margin-bottom: 24px;">
          <p style="margin: 0 0 8px 0; font-size: 13px; color: #92400e;">Policy Number</p>
          <p style="margin: 0 0 12px 0; font-size: 16px; font-weight: 700; font-family: monospace;">${escapeHtmlText(data.policyNumber)}</p>
          <p style="margin: 0 0 8px 0; font-size: 13px; color: #92400e;">Covered Device</p>
          <p style="margin: 0 0 12px 0; font-size: 14px; font-weight: 600;">${escapeHtmlText(data.deviceLabel)}</p>
          <p style="margin: 0 0 4px 0; font-size: 13px; color: #92400e;">Coverage Ends On</p>
          <p style="margin: 0; font-size: 14px; font-weight: 700;">${escapeHtmlText(data.expiryDate)}</p>
        </div>

        <div style="text-align: center; margin: 24px 0;">
          <a href="${escapeHtmlAttribute(safeUrl)}" style="background: #d97706; color: #ffffff; padding: 14px 28px; border-radius: 8px; text-decoration: none; font-weight: 700; font-size: 15px; display: inline-block;">
            Open Ogabassey Assurance
          </a>
        </div>

        <p style="margin: 20px 0 0 0; font-size: 13px; color: #64748b; line-height: 1.5;">
          Open your Profile → <strong>Ogabassey Assurance</strong> hub to check policy details, download your certificate, or file a claim before your coverage window closes.
        </p>
        ${
          data.supportEmail
            ? `<p style="margin: 12px 0 0 0; font-size: 12px; color: #94a3b8;">Need help? Contact ${escapeHtmlText(data.supportEmail)}</p>`
            : ''
        }
        ${
          registrationLine
            ? `<p style="margin: 16px 0 0 0; font-size: 11px; color: #94a3b8;">${registrationLine}</p>`
            : ''
        }
      </div>
    </div>
  </div>
</body>
</html>
  `.trim();
}

export function generateAssuranceExpiringSoonText(
  data: AssuranceExpiringSoonEmailData
): string {
  const safeUrl = sanitizeUrl(data.assuranceUrl) || 'https://usebaci.com';
  const daysText =
    data.daysRemaining <= 0
      ? 'today'
      : data.daysRemaining === 1
        ? 'in 1 day'
        : `in ${data.daysRemaining} days`;

  return [
    `Hello ${data.customerName},`,
    '',
    `Your Ogabassey Assurance protection (${data.policyNumber}) for ${data.deviceLabel} expires ${daysText} (${data.expiryDate}).`,
    '',
    `Open your Profile -> Ogabassey Assurance hub to review your coverage or report damage before expiration: ${safeUrl}`,
    data.supportEmail ? `Support: ${data.supportEmail}` : '',
  ]
    .filter(Boolean)
    .join('\n');
}
