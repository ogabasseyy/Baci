import { escapeHtmlAttribute, escapeHtmlText } from '@/lib/sanitize';
import { sanitizeUrl } from '@/lib/sanitize-core';
import type { MerchantRegistrationInfo } from './shared';
import { buildEscapedRegistrationLine } from './shared';

export interface AssuranceDetailRow {
  label: string;
  value: string;
  monospace?: boolean;
}

export interface AssuranceShellOptions extends MerchantRegistrationInfo {
  title: string;
  subtitle: string;
  accentGradient: string;
  ctaBackground: string;
  cardBackground: string;
  cardBorder: string;
  cardLabelColor: string;
  customerName: string;
  introText: string;
  details: AssuranceDetailRow[];
  ctaLabel: string;
  ctaUrl: string;
  secondaryCtaLabel?: string;
  secondaryCtaUrl?: string;
  calloutText?: string;
  closingText?: string;
  supportEmail?: string;
}

/**
 * Renders the shared sanitized HTML shell for Ogabassey Assurance lifecycle
 * notifications so cadence, inspection, issuance, and claim emails stay uniform.
 */
export function renderAssuranceEmailShell(
  options: AssuranceShellOptions
): string {
  const safeCtaUrl =
    sanitizeUrl(options.ctaUrl) || sanitizeUrl('https://usebaci.com');
  const safeSecondaryUrl = options.secondaryCtaUrl
    ? sanitizeUrl(options.secondaryCtaUrl)
    : undefined;
  const registrationLine = buildEscapedRegistrationLine(options);

  const detailHtml = options.details
    .map((row, idx) => {
      const margin = idx === options.details.length - 1 ? '0' : '0 0 12px 0';
      const font = row.monospace ? ' font-family: monospace;' : '';
      return `
          <p style="margin: 0 0 4px 0; font-size: 13px; color: ${escapeHtmlAttribute(options.cardLabelColor)};">${escapeHtmlText(row.label)}</p>
          <p style="margin: ${margin}; font-size: 14px; font-weight: 700;${font}">${escapeHtmlText(row.value)}</p>`;
    })
    .join('');

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>${escapeHtmlText(options.title)}</title>
</head>
<body style="margin: 0; padding: 0; background-color: #f8fafc; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Arial, sans-serif;">
  <div style="max-width: 600px; margin: 0 auto; padding: 32px 16px;">
    <div style="background: #ffffff; border-radius: 16px; border: 1px solid #e2e8f0; overflow: hidden;">
      <div style="background: ${escapeHtmlAttribute(options.accentGradient)}; padding: 28px 24px; text-align: center; color: #ffffff;">
        <h1 style="margin: 0; font-size: 22px; font-weight: 700;">${escapeHtmlText(options.title)}</h1>
        <p style="margin: 8px 0 0 0; font-size: 14px; opacity: 0.92;">${escapeHtmlText(options.subtitle)}</p>
      </div>
      <div style="padding: 28px 24px; color: #1e293b;">
        <p style="margin: 0 0 16px 0; font-size: 15px;">Hello ${escapeHtmlText(options.customerName)},</p>
        <p style="margin: 0 0 20px 0; font-size: 14px; line-height: 1.6; color: #475569;">${escapeHtmlText(options.introText)}</p>
        <div style="background: ${escapeHtmlAttribute(options.cardBackground)}; border: 1px solid ${escapeHtmlAttribute(options.cardBorder)}; border-radius: 12px; padding: 16px; margin-bottom: 20px;">${detailHtml}
        </div>
        ${options.calloutText ? `<p style="margin: 0 0 20px 0; font-size: 13px; line-height: 1.5; color: #334155; background: #f1f5f9; border-radius: 8px; padding: 12px 14px;">${escapeHtmlText(options.calloutText)}</p>` : ''}
        <div style="text-align: center; margin: 24px 0;">
          <a href="${escapeHtmlAttribute(safeCtaUrl)}" style="background: ${escapeHtmlAttribute(options.ctaBackground)}; color: #ffffff; padding: 14px 28px; border-radius: 8px; text-decoration: none; font-weight: 700; font-size: 15px; display: inline-block;">${escapeHtmlText(options.ctaLabel)}</a>
          ${options.secondaryCtaLabel && safeSecondaryUrl ? `<div style="margin-top: 12px;"><a href="${escapeHtmlAttribute(safeSecondaryUrl)}" style="color: ${escapeHtmlAttribute(options.ctaBackground)}; font-size: 13px; font-weight: 600; text-decoration: underline;">${escapeHtmlText(options.secondaryCtaLabel)}</a></div>` : ''}
        </div>
        ${options.closingText ? `<p style="margin: 20px 0 0 0; font-size: 13px; color: #64748b; line-height: 1.5;">${escapeHtmlText(options.closingText)}</p>` : ''}
        ${options.supportEmail ? `<p style="margin: 12px 0 0 0; font-size: 12px; color: #94a3b8;">Need help? Contact ${escapeHtmlText(options.supportEmail)}</p>` : ''}
        ${registrationLine ? `<p style="margin: 16px 0 0 0; font-size: 11px; color: #94a3b8;">${registrationLine}</p>` : ''}
      </div>
    </div>
  </div>
</body>
</html>`.trim();
}
