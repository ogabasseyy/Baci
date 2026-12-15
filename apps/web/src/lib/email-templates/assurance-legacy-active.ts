import { escapeHtmlAttribute, escapeHtmlText } from '@/lib/sanitize';
import { sanitizeUrl } from '@/lib/sanitize-core';
import type { MerchantRegistrationInfo } from './shared';
import { buildEscapedRegistrationLine } from './shared';

export interface AssuranceLegacyActiveEmailData
  extends MerchantRegistrationInfo {
  customerName: string;
  policyNumber: string;
  deviceLabel: string;
  expiryDate?: string | null;
  merchantName: string;
  assuranceUrl: string;
  supportEmail?: string;
}

export function generateAssuranceLegacyActiveEmail(
  data: AssuranceLegacyActiveEmailData
): string {
  const safeUrl =
    sanitizeUrl(data.assuranceUrl) || sanitizeUrl('https://usebaci.com');
  const registrationLine = buildEscapedRegistrationLine(data);

  return `
<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>Your Ogabassey Assurance Policy Is Active</title>
</head>
<body style="margin: 0; padding: 0; background-color: #f8fafc; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Arial, sans-serif;">
  <div style="max-width: 600px; margin: 0 auto; padding: 32px 16px;">
    <div style="background: #ffffff; border-radius: 16px; border: 1px solid #e2e8f0; overflow: hidden;">
      <div style="background: linear-gradient(135deg, #059669 0%, #047857 100%); padding: 28px 24px; text-align: center; color: #ffffff;">
        <h1 style="margin: 0; font-size: 22px; font-weight: 700;">Your Ogabassey Assurance Policy Is Active</h1>
        <p style="margin: 8px 0 0 0; font-size: 14px; opacity: 0.9;">Manage and claim your active protection right inside the app</p>
      </div>
      <div style="padding: 28px 24px; color: #1e293b;">
        <p style="margin: 0 0 16px 0; font-size: 15px;">Hello ${escapeHtmlText(data.customerName)},</p>
        <p style="margin: 0 0 20px 0; font-size: 14px; line-height: 1.6; color: #475569;">
          Good news! Your active <strong>Ogabassey Assurance</strong> policy has been linked to your ${escapeHtmlText(data.merchantName)} account so you can view your certificate and report damage or file a claim anytime directly in the app or on the web.
        </p>

        <div style="background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 12px; padding: 16px; margin-bottom: 24px;">
          <p style="margin: 0 0 8px 0; font-size: 13px; color: #64748b;">Policy Number</p>
          <p style="margin: 0 0 12px 0; font-size: 16px; font-weight: 700; font-family: monospace;">${escapeHtmlText(data.policyNumber)}</p>
          <p style="margin: 0 0 8px 0; font-size: 13px; color: #64748b;">Covered Device</p>
          <p style="margin: 0${data.expiryDate ? ' 0 12px 0' : ''}; font-size: 14px; font-weight: 600;">${escapeHtmlText(data.deviceLabel)}</p>
          ${
            data.expiryDate
              ? `<p style="margin: 0 0 4px 0; font-size: 13px; color: #64748b;">Active Until</p>
                 <p style="margin: 0; font-size: 14px; font-weight: 600;">${escapeHtmlText(data.expiryDate)}</p>`
              : ''
          }
        </div>

        <div style="text-align: center; margin: 24px 0;">
          <a href="${escapeHtmlAttribute(safeUrl)}" style="background: #059669; color: #ffffff; padding: 14px 28px; border-radius: 8px; text-decoration: none; font-weight: 700; font-size: 15px; display: inline-block;">
            Open Ogabassey Assurance
          </a>
        </div>

        <p style="margin: 20px 0 0 0; font-size: 13px; color: #64748b; line-height: 1.5;">
          Sign in with this email address to open your Profile → <strong>Ogabassey Assurance</strong> hub whenever you need to download your certificate or file a claim.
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

export function generateAssuranceLegacyActiveText(
  data: AssuranceLegacyActiveEmailData
): string {
  const safeUrl = sanitizeUrl(data.assuranceUrl) || 'https://usebaci.com';
  return [
    `Hello ${data.customerName},`,
    '',
    `Your Ogabassey Assurance policy (${data.policyNumber}) for ${data.deviceLabel} is active and linked to your ${data.merchantName} account.`,
    data.expiryDate ? `Valid until: ${data.expiryDate}` : '',
    '',
    `View your policy or report damage / file a claim in the app or online at: ${safeUrl}`,
    data.supportEmail ? `Support: ${data.supportEmail}` : '',
  ]
    .filter(Boolean)
    .join('\n');
}
